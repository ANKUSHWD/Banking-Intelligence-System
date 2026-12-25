import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  AlertCircle,
  ExternalLink,
  BookOpen,
  Copy,
  Check,
  Paperclip,
  X,
  FileText,
  Loader2,
  Mic,
  Square,
  Globe,
  MessageSquare,
  Plus,
  Pencil,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  LogOut,
  Edit2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.js';
import { safeHttpUrl } from '../lib/url.js';
import { formatApiError, isNetworkError, safeReadJson } from '../lib/http.js';

interface Citation {
  bankName: string;
  productName: string;
  pageNumber: number;
  sectionTitle: string | null;
  effectiveDate?: string | null;
  publicationDate?: string | null;
  sourceUrl?: string | null;
  version?: string | null;
  excerpt: string;
}

interface QueryAnalysis {
  detectedLanguage: string;
  userIntent: string;
  needsRetrieval?: boolean;
  englishSearchQuery: string;
  extractedBank?: string;
  extractedProduct?: string;
}

function getHostname(url?: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function getOfficialSources(msg: {
  content: string;
  citations?: Citation[];
  queryAnalysis?: QueryAnalysis;
}): Citation[] {
  if (!msg.citations || msg.citations.length === 0) return [];
  if (msg.queryAnalysis?.needsRetrieval === false) return [];
  if (/not have verified|verified official banking documents|database yet/i.test(msg.content)) return [];

  const seen = new Set<string>();
  const unique: Citation[] = [];
  for (const c of msg.citations) {
    const key = c.sourceUrl || `${c.bankName}|${c.productName}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
    if (unique.length >= 4) break;
  }
  return unique;
}

interface UploadedAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: string;
  extractedText: string;
  truncated?: boolean;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  attachments?: string[];
  citations?: Citation[];
  confidenceScore?: number;
  queryAnalysis?: QueryAnalysis;
  retrievedChunksCount?: number;
}

interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: Message[];
  attachments: UploadedAttachment[];
  isPersisted?: boolean;
  loadedMessages?: boolean;
}

export interface QueuedPrompt {
  id: number;
  text: string;
}

interface ChatAssistantProps {
  isActive?: boolean;
  queuedPrompt?: QueuedPrompt | null;
  onConsumeQueuedPrompt?: (id: number) => void;
  newChatOnReturnNonce?: number;
  onOpenLegal?: (section: 'privacy' | 'terms') => void;
}

const CATEGORIZED_QUESTIONS = [
  { label: '🔥 All-Rounder', q: 'Mujhe aisa credit card samjhao jisme online shopping aur travel rewards milte hain.' },
  { label: '💳 Cards Compare', q: 'HDFC Regalia Gold aur SBI SimplyCLICK ki annual fees aur lounge access compare karo.' },
  { label: '🏠 Floating Home Loan', q: 'What are the RBI guidelines for foreclosure charges on floating rate home loans?' },
  { label: '✈️ Airport Lounges', q: 'HDFC Regalia Gold mein Priority Pass se kitne international lounge visits free milte hain?' },
  { label: '🚫 Exclusions', q: 'Credit card reward points wallet reload ya rent payment par milenge kya?' },
];

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDbTimestamp(iso?: string): string {
  if (!iso) return nowTimeLabel();
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return nowTimeLabel();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function createEmptySession(): ChatSession {
  const id = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    title: 'New Chat',
    updatedAt: Date.now(),
    messages: [],
    attachments: [],
    isPersisted: false,
    loadedMessages: true,
  };
}

function deriveChatTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New Chat';
  return clean.length > 48 ? `${clean.slice(0, 48).trim()}...` : clean;
}

type DateGroupLabel = 'TODAY' | 'YESTERDAY' | 'PREVIOUS 7 DAYS' | 'OLDER';

function getDateGroupLabel(timestampMs: number): DateGroupLabel {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOf7DaysAgo = startOfToday - 7 * 24 * 60 * 60 * 1000;

  if (timestampMs >= startOfToday) return 'TODAY';
  if (timestampMs >= startOfYesterday) return 'YESTERDAY';
  if (timestampMs >= startOf7DaysAgo) return 'PREVIOUS 7 DAYS';
  return 'OLDER';
}

export const ChatAssistant: React.FC<ChatAssistantProps> = ({
  isActive = true,
  queuedPrompt = null,
  onConsumeQueuedPrompt,
  newChatOnReturnNonce = 0,
  onOpenLegal,
}) => {
  const { user, getAccessToken, signOut } = useAuth();
  const initialFreshRef = useRef<ChatSession | null>(null);
  if (!initialFreshRef.current) {
    initialFreshRef.current = createEmptySession();
  }

  const [sessions, setSessions] = useState<ChatSession[]>(() => [initialFreshRef.current!]);
  const [activeSessionId, setActiveSessionId] = useState<string>(initialFreshRef.current.id);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const handleViewportChange = (ev: MediaQueryListEvent) => {
      setSidebarOpen(ev.matches);
    };
    mq.addEventListener('change', handleViewportChange);
    return () => mq.removeEventListener('change', handleViewportChange);
  }, []);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(true);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [inputQuery, setInputQuery] = useState('');
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const isComposingRef = useRef(false);
  const [loadingSessionIds, setLoadingSessionIds] = useState<Record<string, boolean>>({});
  const [uploadingFile, setUploadingFile] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingAttachmentNames, setPendingAttachmentNames] = useState<string[]>([]);
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<any>(null);
  const lastReturnNonceRef = useRef<number>(newChatOnReturnNonce);
  const lastHandledPromptIdRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const messages = activeSession?.messages || [];
  const sessionAttachments = activeSession?.attachments || [];
  const loading = Boolean(loadingSessionIds[activeSession?.id || '']);
  const historySessions = sessions
    .filter((s) => s.isPersisted || s.messages.some((m) => m.role === 'user'))
    .filter((s) => !searchQuery.trim() || s.title.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  // Hydrate authenticated user's persistent conversations from Supabase PostgreSQL
  useEffect(() => {
    let cancelled = false;
    async function loadUserChats() {
      setLoadingHistory(true);
      try {
        const token = await getAccessToken();
        if (!token) return;
        const res = await fetch('/api/chats', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await safeReadJson<{ chats?: Array<{ id: string; title: string; updated_at: string }> }>(res);
        if (!res.ok) {
          if (res.status === 401) formatApiError(res, data, 'Session expired.');
          return;
        }
        const remoteChats: Array<{ id: string; title: string; updated_at: string }> = Array.isArray(
          data?.chats
        )
          ? data.chats
          : [];
        if (cancelled) return;

        const mapped: ChatSession[] = remoteChats.map((c) => ({
          id: c.id,
          title: c.title || 'New Chat',
          updatedAt: new Date(c.updated_at).getTime() || Date.now(),
          messages: [],
          attachments: [],
          isPersisted: true,
          loadedMessages: false,
        }));

        setSessions((prev) => {
          const activeDraft = prev.find((s) => s.id === activeSessionIdRef.current && !s.isPersisted);
          return activeDraft ? [activeDraft, ...mapped] : [createEmptySession(), ...mapped];
        });
      } catch (err) {
        console.warn('Could not load saved chats:', err);
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    }
    loadUserChats();
    return () => {
      cancelled = true;
    };
  }, [user?.id, getAccessToken]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  useEffect(() => {
    if (isActive) scrollToBottom(loading ? 'auto' : 'smooth');
  }, [messages, loading, isActive]);

  const stopActiveAudio = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore stop errors
      }
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore stop errors
      }
      speechRecRef.current = null;
    }
    setRecording(false);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      streamAbortRef.current?.abort();
      stopActiveAudio();
    };
  }, []);

  const openFreshSession = (): ChatSession => {
    stopActiveAudio();
    setPendingAttachmentNames([]);
    setUploadError(null);
    const current = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current);
    const currentHasUserMessages = Boolean(current?.messages.some((m) => m.role === 'user'));

    // Reuse current empty session if the user has not sent any message in it yet
    if (current && !currentHasUserMessages && current.attachments.length === 0) {
      return current;
    }

    const fresh = createEmptySession();
    setSessions((prev) => {
      const kept = prev.filter((s) => s.messages.some((m) => m.role === 'user') || s.attachments.length > 0);
      return [fresh, ...kept];
    });
    setActiveSessionId(fresh.id);
    activeSessionIdRef.current = fresh.id;
    return fresh;
  };

  // When user switches back directly to AI Banking Assistant from another tab,
  // open as New Chat while keeping all previous chats visible in the left sidebar.
  useEffect(() => {
    if (newChatOnReturnNonce !== lastReturnNonceRef.current) {
      lastReturnNonceRef.current = newChatOnReturnNonce;
      openFreshSession();
    }
  }, [newChatOnReturnNonce]);

  // Handle follow-up prompts triggered from Card Explorer or Loan Calculator:
  // keeps all previous Q&As in the active chat and appends the new question below them.
  useEffect(() => {
    if (!queuedPrompt || queuedPrompt.id === lastHandledPromptIdRef.current) return;
    const targetId = activeSessionIdRef.current;
    if (loadingSessionIds[targetId]) return;

    lastHandledPromptIdRef.current = queuedPrompt.id;
    onConsumeQueuedPrompt?.(queuedPrompt.id);
    handleSend(queuedPrompt.text, targetId);
  }, [queuedPrompt, loadingSessionIds, onConsumeQueuedPrompt]);

  // Auto-enable typing in the send box when user types printable keys anywhere on screen
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (!isActive || selectedCitation) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const inputEl = textInputRef.current;
      if (!inputEl || document.activeElement === inputEl) return;

      if (e.key.length !== 1 && e.key !== 'Backspace' && e.key !== 'Process') return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (e.key === ' ' && (tag === 'BUTTON' || tag === 'A')) return;

      inputEl.focus();
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isActive, selectedCitation]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setCopiedId(null);
    }, 2000);
  };

  const handleResetChat = () => {
    openFreshSession();
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setSidebarOpen(false);
    }
  };

  const handleSelectSession = async (sessionId: string) => {
    stopActiveAudio();
    setPendingAttachmentNames([]);
    setUploadError(null);
    setActiveSessionId(sessionId);
    activeSessionIdRef.current = sessionId;
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setSidebarOpen(false);
    }

    const existing = sessionsRef.current.find((s) => s.id === sessionId);
    if (!existing || !existing.isPersisted || existing.loadedMessages) {
      return;
    }

    setLoadingChatId(sessionId);
    try {
      const token = await getAccessToken();
      if (!token) return;
      const res = await fetch(`/api/chats/${encodeURIComponent(sessionId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeReadJson(res);
      if (!res.ok) {
        if (res.status === 401) formatApiError(res, data, 'Session expired.');
        return;
      }
      const dbMessages: Array<any> = Array.isArray(data?.messages) ? data.messages : [];
      const mappedMessages: Message[] = dbMessages.map((m) => ({
        id: m.id,
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content || '',
        timestamp: formatDbTimestamp(m.created_at),
        attachments: Array.isArray(m.metadata?.attachments) ? m.metadata.attachments : undefined,
        citations: Array.isArray(m.metadata?.citations) ? m.metadata.citations : undefined,
        confidenceScore:
          typeof m.metadata?.confidenceScore === 'number' ? m.metadata.confidenceScore : undefined,
        queryAnalysis: m.metadata?.queryAnalysis,
        retrievedChunksCount: m.metadata?.retrievedChunksCount,
      }));

      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                title: data?.chat?.title || s.title,
                updatedAt: data?.chat?.updated_at
                  ? new Date(data.chat.updated_at).getTime()
                  : s.updatedAt,
                messages: mappedMessages,
                loadedMessages: true,
              }
            : s
        )
      );
    } catch (err) {
      console.warn('Could not load conversation messages:', err);
    } finally {
      setLoadingChatId((cur) => (cur === sessionId ? null : cur));
    }
  };

  const handleStartRename = (e: React.MouseEvent, session: ChatSession) => {
    e.stopPropagation();
    setRenamingChatId(session.id);
    setRenameDraft(session.title);
  };

  const handleCommitRename = async (sessionId: string) => {
    const trimmed = renameDraft.replace(/\s+/g, ' ').trim().slice(0, 120);
    setRenamingChatId(null);
    if (!trimmed) return;

    const current = sessionsRef.current.find((s) => s.id === sessionId);
    if (!current || current.title === trimmed) return;

    setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, title: trimmed } : s)));
    if (!current.isPersisted) return;

    try {
      const token = await getAccessToken();
      if (!token) return;
      const res = await fetch(`/api/chats/${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ title: trimmed }),
      });
      if (res.status === 401) {
        formatApiError(res, null, 'Session expired.');
      }
    } catch (err) {
      console.warn('Could not rename conversation:', err);
    }
  };

  const handleDeleteSession = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    const target = sessionsRef.current.find((s) => s.id === sessionId);
    const remaining = sessionsRef.current.filter((s) => s.id !== sessionId);
    if (sessionId === activeSessionIdRef.current) {
      if (remaining.length > 0) {
        setSessions(remaining);
        setActiveSessionId(remaining[0].id);
        activeSessionIdRef.current = remaining[0].id;
      } else {
        const fresh = createEmptySession();
        setSessions([fresh]);
        setActiveSessionId(fresh.id);
        activeSessionIdRef.current = fresh.id;
      }
    } else {
      setSessions(remaining);
    }

    if (target?.isPersisted) {
      try {
        const token = await getAccessToken();
        if (token) {
          await fetch(`/api/chats/${encodeURIComponent(sessionId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
        }
      } catch {
        // ignore delete network errors
      }
    }
  };

  const updateSessionById = (sessionId: string, updater: (session: ChatSession) => ChatSession) => {
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? updater(s) : s)));
  };

  const handleToggleSpeech = async () => {
    if (loading || uploadingFile || transcribing) return;

    if (recording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      } else if (speechRecRef.current) {
        speechRecRef.current.stop();
      }
      setRecording(false);
      return;
    }

    setUploadError(null);

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];

        const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
        const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported?.(t));
        const recorder = chosenType ? new MediaRecorder(stream, { mimeType: chosenType }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
          setRecording(false);

          const blobType = recorder.mimeType || chosenType || 'audio/webm';
          const audioBlob = new Blob(audioChunksRef.current, { type: blobType });
          audioChunksRef.current = [];
          if (audioBlob.size === 0) {
            requestAnimationFrame(() => textInputRef.current?.focus());
            return;
          }

          setTranscribing(true);
          try {
            const ext = blobType.includes('mp4') ? 'm4a' : blobType.includes('ogg') ? 'ogg' : 'webm';
            const formData = new FormData();
            formData.append('audio', audioBlob, `speech.${ext}`);

            const token = await getAccessToken();
            const headers: Record<string, string> = {};
            if (token) headers.Authorization = `Bearer ${token}`;

            const res = await fetch('/api/chat/transcribe', {
              method: 'POST',
              headers,
              body: formData,
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              throw new Error(data?.error || 'Could not transcribe spoken audio.');
            }
            const rawTranscript = typeof data?.transcript === 'string' ? data.transcript.trim() : '';
            const isNoiseOnly = /^(<noise>|\[noise\]|\(noise\)|<silence>|\[silence\])$/i.test(rawTranscript);
            if (rawTranscript && !isNoiseOnly) {
              setInputQuery((prev) => (prev.trim() ? `${prev.trim()} ${rawTranscript}` : rawTranscript));
            } else {
              setUploadError('No clear speech detected — please try speaking again.');
            }
          } catch (err: any) {
            setUploadError(err.message || 'Speech transcription failed.');
          } finally {
            setTranscribing(false);
            requestAnimationFrame(() => textInputRef.current?.focus());
          }
        };

        recorder.start();
        setRecording(true);
        requestAnimationFrame(() => textInputRef.current?.focus());
        return;
      } catch (micErr: any) {
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
        const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SpeechRecognitionCtor) {
          setUploadError(micErr?.message || 'Microphone access was denied or is unavailable.');
          requestAnimationFrame(() => textInputRef.current?.focus());
          return;
        }
      }
    }

    const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      setUploadError('Spoken audio recording is not supported in this browser.');
      requestAnimationFrame(() => textInputRef.current?.focus());
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-IN';
      recognition.onresult = (event: any) => {
        const transcript = Array.from(event.results || [])
          .map((r: any) => r[0]?.transcript || '')
          .join(' ')
          .trim();
        if (transcript) {
          setInputQuery((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
          requestAnimationFrame(() => textInputRef.current?.focus());
        }
      };
      recognition.onerror = (ev: any) => {
        setUploadError(`Speech recognition error: ${ev?.error || 'unavailable'}`);
        setRecording(false);
        requestAnimationFrame(() => textInputRef.current?.focus());
      };
      recognition.onend = () => {
        setRecording(false);
        speechRecRef.current = null;
        requestAnimationFrame(() => textInputRef.current?.focus());
      };
      speechRecRef.current = recognition;
      recognition.start();
      setRecording(true);
      requestAnimationFrame(() => textInputRef.current?.focus());
    } catch (err: any) {
      setUploadError(err?.message || 'Could not start speech recognition.');
      setRecording(false);
      requestAnimationFrame(() => textInputRef.current?.focus());
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const targetSessionId = activeSessionIdRef.current;
    setUploadingFile(true);
    setUploadError(null);

    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      for (const file of files) {
        const lowerName = file.name.toLowerCase();
        if (/\.(?:php[3-8]?|phtml|phar|pht|cgi|asp|aspx|jsp|exe|dll|bat|cmd|sh|ps1|svg|html|htm)(?:\.|$)/i.test(lowerName)) {
          throw new Error(`Upload blocked: "${file.name}" uses a restricted script or executable extension.`);
        }
        const formData = new FormData();
        formData.append('file', file);

        const res = await fetch('/api/chat/upload', {
          method: 'POST',
          headers,
          body: formData,
        });
        const data = await safeReadJson(res);
        if (!res.ok) {
          throw new Error(formatApiError(res, data, `Failed to upload ${file.name}`));
        }
        if (!data?.attachment) {
          throw new Error(`The server returned an empty attachment payload for ${file.name}.`);
        }

        updateSessionById(targetSessionId, (s) => ({
          ...s,
          attachments: [...s.attachments, data.attachment],
          updatedAt: Date.now(),
        }));
        setPendingAttachmentNames((prev) => [...prev, data.attachment.fileName]);
      }
    } catch (err: any) {
      setUploadError(err.message || 'Could not process uploaded file.');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      requestAnimationFrame(() => textInputRef.current?.focus());
    }
  };

  const handleRemoveAttachment = (id: string, fileName: string) => {
    const targetSessionId = activeSessionIdRef.current;
    updateSessionById(targetSessionId, (s) => ({
      ...s,
      attachments: s.attachments.filter((a) => a.id !== id),
    }));
    setPendingAttachmentNames((prev) => prev.filter((n) => n !== fileName));
  };

  const animateTextTypewriter = async (
    targetSessionId: string,
    fullText: string,
    targetMessageId: string,
    metadata: Partial<Message>
  ) => {
    const totalLength = fullText.length;
    let currentLength = 0;
    const chunkSize = Math.max(12, Math.floor(totalLength / 35));

    while (currentLength < totalLength && mountedRef.current) {
      currentLength = Math.min(totalLength, currentLength + chunkSize);
      const partialText = fullText.slice(0, currentLength);

      updateSessionById(targetSessionId, (s) => ({
        ...s,
        updatedAt: Date.now(),
        messages: s.messages.map((m) =>
          m.id === targetMessageId
            ? {
                ...m,
                content: partialText,
                ...metadata,
              }
            : m
        ),
      }));

      await new Promise((r) => setTimeout(r, 28));
    }
  };

  const handleSend = async (questionText?: string, forcedSessionId?: string) => {
    const targetSessionId = forcedSessionId || activeSessionIdRef.current;
    const targetSession = sessionsRef.current.find((s) => s.id === targetSessionId);
    if (!targetSession) return;

    const rawText = (questionText ?? inputQuery).trim();
    if (
      (!rawText && targetSession.attachments.length === 0) ||
      loadingSessionIds[targetSessionId] ||
      uploadingFile ||
      recording ||
      transcribing
    ) {
      return;
    }

    const effectiveQuestion = rawText || 'Please analyze the uploaded file(s) and summarize the key details.';

    const chatHistory = targetSession.messages
      .filter((m) => !m.id.startsWith('welcome') && m.content.trim().length > 0)
      .map((m) => ({
        role: m.role === 'user' ? ('user' as const) : ('model' as const),
        parts: [{ text: m.content }],
      }));

    const attachedNamesForTurn = [...pendingAttachmentNames];
    const userMsg: Message = {
      id: `${Date.now()}`,
      role: 'user',
      content: effectiveQuestion,
      attachments: attachedNamesForTurn.length > 0 ? attachedNamesForTurn : undefined,
      timestamp: nowTimeLabel(),
    };

    const assistantId = `${Date.now() + 1}`;
    const assistantPlaceholder: Message = {
      id: assistantId,
      role: 'assistant',
      content: '',
      timestamp: nowTimeLabel(),
    };

    const isFirstUserTurn = !targetSession.messages.some((m) => m.role === 'user');
    updateSessionById(targetSessionId, (s) => ({
      ...s,
      title: isFirstUserTurn ? deriveChatTitle(effectiveQuestion) : s.title,
      updatedAt: Date.now(),
      messages: [...s.messages, userMsg, assistantPlaceholder],
    }));

    if (!questionText) {
      setInputQuery('');
      requestAnimationFrame(() => textInputRef.current?.focus());
    }
    setPendingAttachmentNames([]);
    setUploadError(null);
    setLoadingSessionIds((prev) => ({ ...prev, [targetSessionId]: true }));

    let currentSessionId = targetSessionId;
    const promoteSessionId = (persistedId?: string, persistedTitle?: string) => {
      if (!persistedId) return;
      const prevId = currentSessionId;
      if (prevId !== persistedId) {
        currentSessionId = persistedId;
        setSessions((prev) =>
          prev.map((s) =>
            s.id === prevId
              ? {
                  ...s,
                  id: persistedId,
                  isPersisted: true,
                  loadedMessages: true,
                  title: persistedTitle || s.title,
                }
              : s
          )
        );
        if (activeSessionIdRef.current === prevId) {
          setActiveSessionId(persistedId);
          activeSessionIdRef.current = persistedId;
        }
        setLoadingSessionIds((prev) => {
          const next = { ...prev };
          delete next[prevId];
          next[persistedId] = true;
          return next;
        });
      } else if (persistedTitle) {
        updateSessionById(persistedId, (s) => ({ ...s, title: persistedTitle }));
      }
    };

    const requestPayload = {
      question: effectiveQuestion,
      history: chatHistory,
      attachments: targetSession.attachments,
      chatId: targetSession.isPersisted ? targetSession.id : undefined,
    };

    const token = await getAccessToken();
    const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) authHeaders.Authorization = `Bearer ${token}`;

    streamAbortRef.current?.abort();
    const streamController = new AbortController();
    streamAbortRef.current = streamController;

    try {
      const response = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: authHeaders,
        signal: streamController.signal,
        body: JSON.stringify(requestPayload),
      });

      if (!response.ok || !response.body) {
        const errData = await safeReadJson(response);
        throw new Error(formatApiError(response, errData, 'Streaming failed, falling back to standard API.'));
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let didReceiveTokens = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data: ')) {
            const dataStr = trimmed.slice(6);
            let data: any;
            try {
              data = JSON.parse(dataStr);
            } catch {
              continue;
            }
            if (data.type === 'error') {
              throw new Error(data.error || 'Stream returned an error.');
            } else if (data.type === 'metadata') {
              promoteSessionId(data.chatId, data.chatTitle);
              updateSessionById(currentSessionId, (s) => ({
                ...s,
                updatedAt: Date.now(),
                messages: s.messages.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        citations: data.citations || [],
                        confidenceScore: data.confidenceScore,
                        queryAnalysis: data.queryAnalysis,
                        retrievedChunksCount: data.retrievedChunksCount,
                      }
                    : m
                ),
              }));
            } else if (data.type === 'token') {
              if (typeof data.text === 'string' && data.text.length > 0) didReceiveTokens = true;
              updateSessionById(currentSessionId, (s) => ({
                ...s,
                updatedAt: Date.now(),
                messages: s.messages.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        content: m.content + data.text,
                      }
                    : m
                ),
              }));
            } else if (data.type === 'done') {
              promoteSessionId(data.chatId, data.chatTitle);
            }
          }
        }
      }

      if (!didReceiveTokens) {
        throw new Error('The AI stream ended with an empty response.');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || streamController.signal.aborted) return;
      if (isNetworkError(err)) {
        updateSessionById(currentSessionId, (s) => ({
          ...s,
          updatedAt: Date.now(),
          messages: s.messages.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: '⚠️ **Offline:** Unable to reach BankIQ AI. Please reconnect to the internet and try again.',
                }
              : m
          ),
        }));
        return;
      }
      console.warn('Streaming error, executing smooth typewriter REST fallback:', err.message);
      try {
        const fallbackRes = await fetch('/api/chat', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(requestPayload),
        });
        const data = await safeReadJson(fallbackRes);
        if (!fallbackRes.ok) {
          throw new Error(formatApiError(fallbackRes, data, 'Could not generate response.'));
        }
        if (typeof data?.answer !== 'string' || !data.answer.trim()) {
          throw new Error('The server returned an empty AI response. Please try asking again.');
        }
        promoteSessionId(data.chatId, data.chatTitle);
        await animateTextTypewriter(currentSessionId, data.answer, assistantId, {
          citations: data.citations || [],
          confidenceScore: data.confidenceScore,
          queryAnalysis: data.queryAnalysis,
          retrievedChunksCount: data.retrievedChunksCount,
        });
      } catch (finalErr: any) {
        updateSessionById(currentSessionId, (s) => ({
          ...s,
          updatedAt: Date.now(),
          messages: s.messages.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: `⚠️ **Error:** ${
                    isNetworkError(finalErr)
                      ? 'You appear to be offline. Check your internet connection and try again.'
                      : finalErr.message || 'Unable to connect to BankIQ AI right now. Please try again in a moment.'
                  }`,
                }
              : m
          ),
        }));
      }
    } finally {
      setLoadingSessionIds((prev) => ({ ...prev, [currentSessionId]: false, [targetSessionId]: false }));
      if (!questionText) {
        requestAnimationFrame(() => textInputRef.current?.focus());
      }
    }
  };

  const isFreshView =
    loadingChatId !== activeSession?.id &&
    !messages.some((m) => m.role === 'user') &&
    sessionAttachments.length === 0 &&
    !loading;

  const renderComposer = (centered: boolean) => (
    <div className="w-full">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.txt,.md,.csv,.tsv,.json,.docx,.xlsx,.pptx,.mp3,.wav,.ogg,.m4a,.mp4,.webm"
        multiple
        onChange={handleFileSelect}
        className="hidden"
        aria-label="Upload file to assistant"
      />
      <div
        className={`flex items-center bg-white dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700/80 rounded-full focus-within:border-sky-500/80 focus-within:ring-2 focus-within:ring-sky-500/20 transition-all ${
          centered
            ? 'px-2 py-1.5 shadow-lg dark:shadow-2xl dark:shadow-black/40'
            : 'px-1.5 py-1 shadow-md dark:shadow-lg dark:shadow-black/30'
        }`}
      >
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={loading || uploadingFile || recording || transcribing}
          title="Upload any file (PDF, image, audio, text, CSV, DOCX, code, etc.)"
          aria-label="Upload file"
          className="p-2.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {uploadingFile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
        </button>

        <div className="relative flex-1 flex items-center min-w-0" onClick={() => textInputRef.current?.focus()}>
          {!inputQuery && !isComposing && isInputFocused && !recording && !transcribing && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-3 flex items-center space-x-1.5 text-sm text-slate-400 dark:text-slate-500 select-none"
            >
              <span className="inline-block w-[2px] h-4 bg-sky-500 rounded-full animate-blink-cursor" />
              <span>Ask anything</span>
            </div>
          )}
          <input
            ref={textInputRef}
            type="text"
            value={inputQuery}
            onChange={(e) => setInputQuery(e.target.value)}
            onFocus={() => setIsInputFocused(true)}
            onBlur={() => setIsInputFocused(false)}
            onCompositionStart={() => {
              isComposingRef.current = true;
              setIsComposing(true);
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
              setIsComposing(false);
            }}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !isComposingRef.current &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                handleSend();
              }
            }}
            placeholder={
              recording
                ? 'Listening... click mic to stop'
                : transcribing
                ? 'Transcribing spoken audio...'
                : !isInputFocused
                ? 'Ask anything'
                : ''
            }
            aria-label="Ask anything"
            className={`w-full bg-transparent px-3 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none ${
              isInputFocused && !inputQuery && !isComposing ? 'caret-transparent' : 'caret-sky-500'
            }`}
          />
        </div>

        <button
          type="button"
          onClick={handleToggleSpeech}
          disabled={loading || uploadingFile || transcribing}
          title={recording ? 'Stop recording spoken audio' : 'Speak your question (spoken-word audio)'}
          aria-label={recording ? 'Stop spoken audio' : 'Speak to ask'}
          className={`mr-1 p-2.5 rounded-full transition-all cursor-pointer disabled:opacity-50 ${
            recording
              ? 'bg-red-500/15 text-red-500 hover:bg-red-500/25 animate-pulse'
              : 'text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {transcribing ? (
            <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
          ) : recording ? (
            <Square className="w-4 h-4 fill-current" />
          ) : (
            <Mic className="w-4 h-4" />
          )}
        </button>

        <button
          type="button"
          onClick={() => handleSend()}
          disabled={loading || uploadingFile || recording || transcribing || (!inputQuery.trim() && sessionAttachments.length === 0)}
          aria-label="Send message"
          className="p-2.5 rounded-full bg-sky-500 hover:bg-sky-400 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 dark:disabled:text-slate-600 text-white transition-all shadow-md shadow-sky-500/20 cursor-pointer"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  const mobileNewChatFabClass =
    'sm:hidden absolute right-3 z-20 w-12 h-12 rounded-2xl flex items-center justify-center bg-gradient-to-b from-sky-400 via-sky-500 to-sky-600 text-white border-t border-white/40 border-b-4 border-b-sky-800 dark:border-b-sky-900 shadow-[0_8px_18px_-3px_rgba(2,132,199,0.55),0_3px_6px_rgba(0,0,0,0.25)] active:translate-y-[2px] active:border-b-2 active:shadow-[0_3px_8px_rgba(2,132,199,0.45)] transition-all duration-150 cursor-pointer';

  return (
    <div className="relative flex h-[calc(100dvh-7.5rem)] lg:h-[calc(100dvh-65px)] w-full overflow-hidden">
      {/* Mobile backdrop for narrow (<768px) drawer */}
      {sidebarOpen && (
        <div
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
          className="md:hidden fixed inset-0 top-[7.5rem] z-30 bg-black/50 backdrop-blur-[1px]"
        />
      )}

      {/* Left Chat History Sidebar (edge-to-edge on desktop/tablet, overlay drawer on <768px mobile) */}
      {sidebarOpen && (
        <aside
          aria-label="Chat History"
          className="fixed top-[7.5rem] bottom-0 left-0 z-40 w-72 md:static md:w-64 flex-shrink-0 bg-white dark:bg-slate-950 md:bg-slate-50/90 md:dark:bg-[#0b0f17] border-r border-slate-200 dark:border-slate-800/80 flex flex-col overflow-hidden"
        >
          {/* Sidebar Header */}
          <div className="px-3 pt-3 pb-2 flex items-center justify-between">
            <span className="px-1.5 text-sm font-semibold tracking-tight text-slate-800 dark:text-slate-100">
              BankIQ
            </span>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Hide chat history"
              aria-label="Hide chat history"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          {/* Primary New Chat row */}
          <div className="px-2 pb-2 space-y-2">
            <button
              type="button"
              onClick={handleResetChat}
              className="w-full flex items-center space-x-2.5 px-3 py-2 rounded-xl text-sm font-medium bg-slate-200/70 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 transition-colors cursor-pointer"
              title="Start New Chat"
            >
              <Plus className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>New Chat</span>
            </button>

            {/* Search Chat History */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats..."
                aria-label="Search chat history"
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:border-sky-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Date-Grouped Conversation History */}
          <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-3">
            {loadingHistory ? (
              <div className="px-3 py-6 flex items-center justify-center space-x-2 text-xs text-slate-400 dark:text-slate-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
                <span>Loading history...</span>
              </div>
            ) : historySessions.length === 0 ? (
              <div className="px-3 py-4 text-xs text-slate-400 dark:text-slate-500">
                {searchQuery ? 'No matching conversations.' : 'Your previous conversations will appear here.'}
              </div>
            ) : (
              (['TODAY', 'YESTERDAY', 'PREVIOUS 7 DAYS', 'OLDER'] as DateGroupLabel[]).map((groupLabel) => {
                const groupItems = historySessions.filter(
                  (s) => getDateGroupLabel(s.updatedAt) === groupLabel
                );
                if (groupItems.length === 0) return null;

                return (
                  <div key={groupLabel} className="space-y-0.5">
                    <p className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      {groupLabel}
                    </p>
                    {groupItems.map((session) => {
                      const isSelected = session.id === activeSession?.id;
                      const isRenaming = renamingChatId === session.id;
                      return (
                        <div
                          key={session.id}
                          onClick={() => !isRenaming && handleSelectSession(session.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (!isRenaming && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              handleSelectSession(session.id);
                            }
                          }}
                          className={`group flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300 font-medium'
                              : 'hover:bg-slate-200/60 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <div className="min-w-0 flex-1 flex items-center space-x-2">
                            {loadingSessionIds[session.id] || loadingChatId === session.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500 flex-shrink-0" />
                            ) : (
                              <MessageSquare className="w-3.5 h-3.5 flex-shrink-0 opacity-60" />
                            )}
                            {isRenaming ? (
                              <input
                                type="text"
                                autoFocus
                                value={renameDraft}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onBlur={() => handleCommitRename(session.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleCommitRename(session.id);
                                  } else if (e.key === 'Escape') {
                                    setRenamingChatId(null);
                                  }
                                }}
                                aria-label="Rename conversation"
                                className="w-full bg-white dark:bg-slate-900 border border-sky-500 rounded px-1.5 py-0.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                              />
                            ) : (
                              <span className="text-xs truncate">{session.title}</span>
                            )}
                          </div>
                          {!isRenaming && (
                            <div className="flex items-center space-x-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={(e) => handleStartRename(e, session)}
                                title="Rename conversation"
                                aria-label={`Rename ${session.title}`}
                                className="p-1 rounded text-slate-400 hover:text-sky-500 transition-colors cursor-pointer"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleDeleteSession(e, session.id)}
                                title="Delete chat"
                                aria-label={`Delete ${session.title}`}
                                className="p-1 rounded text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>

          {/* User Account Footer (shown only when signed in) */}
          {user && (
            <div className="p-3 border-t border-slate-200 dark:border-slate-800/80 bg-slate-100/70 dark:bg-slate-900/50">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1.5">
                User Account
              </p>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center space-x-2 min-w-0">
                  <div className="w-7 h-7 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-600 dark:text-sky-400 flex items-center justify-center text-xs font-semibold flex-shrink-0">
                    {(user?.user_metadata?.full_name || user?.email || 'U').slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    {user?.user_metadata?.full_name && (
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                        {user.user_metadata.full_name}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate" title={user?.email}>
                      {user?.email}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer flex-shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
              {onOpenLegal && (
                <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/70 flex items-center justify-between text-[10px] text-slate-600 dark:text-slate-400">
                  <button
                    type="button"
                    onClick={() => onOpenLegal('privacy')}
                    className="hover:text-sky-600 dark:hover:text-sky-400 underline underline-offset-2 cursor-pointer"
                  >
                    Privacy &amp; Data Deletion
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLegal('terms')}
                    className="hover:text-sky-600 dark:hover:text-sky-400 underline underline-offset-2 cursor-pointer"
                  >
                    Terms &amp; Disclaimers
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {/* Main Conversation Canvas */}
      <div className="relative flex-1 min-w-0 flex flex-col">
        {/* Top-left Sidebar Re-open Toggle (only when sidebar is collapsed) */}
        {!sidebarOpen && (
          <div className="px-3 sm:px-4 pt-3 flex items-center">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              title="Show chat history"
              aria-label="Show chat history"
              className="p-2 rounded-xl bg-white/90 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800 shadow-sm transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {isFreshView ? (
          /* Centered Empty / New Chat Architecture */
          <div className="relative flex-1 flex flex-col items-center justify-center px-4 pb-16 sm:pb-12 overflow-y-auto">
            <div className="w-full max-w-2xl flex flex-col items-center">
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-center mb-6">
                Ready to explore Indian banking?
              </h1>

              {renderComposer(true)}

              {uploadError && (
                <div className="mt-3 flex items-center space-x-1.5 text-xs text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 px-3 py-1.5 rounded-xl">
                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{uploadError}</span>
                </div>
              )}

              {/* Suggested Prompts below the centered input */}
              <div className="w-full max-w-xl mt-5 space-y-1">
                {CATEGORIZED_QUESTIONS.map((item, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => handleSend(item.q)}
                    disabled={loading}
                    className="w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-left text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    <span className="text-xs font-medium text-sky-600 dark:text-sky-400 whitespace-nowrap flex-shrink-0">
                      {item.label}
                    </span>
                    <span className="truncate text-slate-500 dark:text-slate-400 text-xs sm:text-sm">
                      {item.q}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile/phone-only 3D Pencil New Chat button */}
            <button
              type="button"
              onClick={handleResetChat}
              title="New Chat"
              aria-label="Start new chat"
              className={`${mobileNewChatFabClass} bottom-4`}
            >
              <Pencil className="w-5 h-5 drop-shadow-sm" />
            </button>
          </div>
        ) : (
          /* Active Conversation Architecture */
          <>
            <div className="relative flex-1 min-h-0 flex flex-col">
              <div aria-live="polite" aria-label="Conversation messages" className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 pb-16 sm:pb-4">
                <div className="max-w-3xl mx-auto space-y-5">
                  {loadingChatId === activeSession?.id && (
                    <div className="py-12 flex items-center justify-center space-x-2 text-xs text-slate-500 dark:text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                      <span>Restoring conversation messages...</span>
                    </div>
                  )}
                  {messages.filter((m) => !m.id.startsWith('welcome')).map((msg) => {
                    const officialSources = msg.role === 'assistant' ? getOfficialSources(msg) : [];
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={
                            msg.role === 'user'
                              ? 'max-w-[85%] sm:max-w-[75%] rounded-3xl px-4 py-2.5 bg-slate-200/85 dark:bg-slate-800 text-slate-900 dark:text-slate-100 transition-colors'
                              : 'w-full text-slate-800 dark:text-slate-100 py-1 transition-colors'
                          }
                        >
                          {officialSources.length > 0 && msg.queryAnalysis && (
                            <div className="mb-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 px-2 py-0.5 rounded-full font-medium">
                                {msg.queryAnalysis.detectedLanguage}
                              </span>
                              <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-full font-medium">
                                {officialSources.length} official {officialSources.length === 1 ? 'source' : 'sources'}
                              </span>
                            </div>
                          )}

                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mb-2 flex flex-wrap gap-1.5">
                              {msg.attachments.map((name, idx) => (
                                <span
                                  key={idx}
                                  className="inline-flex items-center space-x-1 bg-slate-300/70 dark:bg-slate-700/80 text-slate-800 dark:text-slate-100 px-2 py-0.5 rounded-md text-[11px] font-medium"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span className="truncate max-w-[180px]">{name}</span>
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="text-sm sm:text-[15px] leading-relaxed whitespace-pre-wrap space-y-2">{msg.content}</div>

                          {officialSources.length > 0 && (
                            <div className="mt-4 pt-3 border-t border-slate-200/80 dark:border-slate-800/80">
                              <div className="flex items-center space-x-1.5 text-xs text-slate-600 dark:text-slate-300 font-semibold mb-2">
                                <Globe className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400" />
                                <span>Official Sources</span>
                              </div>
                              <div className="flex flex-col gap-1.5">
                                {officialSources.map((c, i) => {
                                  const host = getHostname(c.sourceUrl);
                                  return (
                                    <div
                                      key={i}
                                      className="flex items-center justify-between gap-2 bg-slate-100/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs"
                                    >
                                      <div className="min-w-0 flex-1">
                                        {safeHttpUrl(c.sourceUrl) ? (
                                          <a
                                            href={safeHttpUrl(c.sourceUrl)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="group flex items-center space-x-1.5 text-slate-800 dark:text-slate-200 hover:text-sky-600 dark:hover:text-sky-400 font-medium"
                                          >
                                            <span className="truncate">
                                              {c.bankName} — {c.productName}
                                            </span>
                                            <ExternalLink className="w-3 h-3 flex-shrink-0 text-sky-500 dark:text-sky-400 opacity-80 group-hover:opacity-100" />
                                          </a>
                                        ) : (
                                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate block">
                                            {c.bankName} — {c.productName}
                                          </span>
                                        )}
                                        {safeHttpUrl(c.sourceUrl) && (
                                          <a
                                            href={safeHttpUrl(c.sourceUrl)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline truncate block mt-0.5"
                                          >
                                            {host ? `${host} · ` : ''}
                                            {c.sourceUrl}
                                          </a>
                                        )}
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setSelectedCitation(c)}
                                        title="View retrieved passage"
                                        className="flex-shrink-0 inline-flex items-center space-x-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 px-2 py-1 rounded-lg transition-colors cursor-pointer"
                                      >
                                        <BookOpen className="w-3 h-3 text-sky-500" />
                                        <span>Excerpt</span>
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="text-[10px] mt-2 flex items-center justify-between text-slate-400 dark:text-slate-500">
                            <div className="flex items-center space-x-3">
                              <span>{msg.timestamp}</span>
                              {msg.role === 'assistant' && msg.content && (
                                <button
                                  onClick={() => handleCopy(msg.id, msg.content)}
                                  className="flex items-center space-x-1 text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors cursor-pointer"
                                >
                                  {copiedId === msg.id ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-500 dark:text-emerald-400" />
                                      <span className="text-emerald-500 dark:text-emerald-400">Copied!</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                            {officialSources.length > 0 && msg.confidenceScore !== undefined && msg.confidenceScore > 0 && (
                              <span>Confidence: {Math.round(msg.confidenceScore * 100)}%</span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {loading && (
                    <div aria-label="Generating response" className="flex items-center py-2">
                      <div className="flex space-x-1.5">
                        <div className="w-2 h-2 rounded-full bg-sky-500 animate-bounce"></div>
                        <div className="w-2 h-2 rounded-full bg-sky-500 animate-bounce [animation-delay:0.2s]"></div>
                        <div className="w-2 h-2 rounded-full bg-sky-500 animate-bounce [animation-delay:0.4s]"></div>
                      </div>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>
              </div>

              {/* Mobile/phone-only 3D Pencil New Chat button (never shown on tablet/desktop) */}
              <button
                type="button"
                onClick={handleResetChat}
                title="New Chat"
                aria-label="Start new chat"
                className={`${mobileNewChatFabClass} bottom-3`}
              >
                <Pencil className="w-5 h-5 drop-shadow-sm" />
              </button>
            </div>

            {/* Bottom Docked Composer & Context Area */}
            <div className="w-full max-w-3xl mx-auto px-3 sm:px-6 pb-3 sm:pb-5 pt-2">
              {/* Active Uploaded Files in Chat Context */}
              {(sessionAttachments.length > 0 || uploadError) && (
                <div className="mt-1.5 mb-2 flex flex-wrap items-center gap-2">
                  {sessionAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center space-x-1.5 bg-sky-500/10 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25 px-2.5 py-1 rounded-lg text-xs"
                    >
                      <FileText className="w-3.5 h-3.5 flex-shrink-0" />
                      <span className="truncate max-w-[200px] font-medium" title={att.fileName}>
                        {att.fileName}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(att.id, att.fileName)}
                        title="Remove file from chat context"
                        className="text-sky-600/70 dark:text-sky-300/70 hover:text-red-500 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  {uploadError && (
                    <div className="flex items-center space-x-1.5 text-xs text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 px-2.5 py-1 rounded-lg">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>{uploadError}</span>
                    </div>
                  )}
                </div>
              )}

              {renderComposer(false)}
            </div>
          </>
        )}
      </div>

      {/* Official Source Inspector Modal */}
      {selectedCitation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-2">
                <Globe className="w-5 h-5 text-sky-500 dark:text-sky-400" />
                <h3 className="font-semibold text-slate-900 dark:text-white">Official Source</h3>
              </div>
              <button
                onClick={() => setSelectedCitation(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2 bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800/80">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Institution:</span>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">{selectedCitation.bankName}</p>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Document / Product:</span>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">{selectedCitation.productName}</p>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Reference:</span>
                  <p className="font-semibold text-sky-600 dark:text-sky-400">Page #{selectedCitation.pageNumber}</p>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Section:</span>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">{selectedCitation.sectionTitle || 'General Terms'}</p>
                </div>
                {selectedCitation.effectiveDate && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Effective Date:</span>
                    <p className="font-semibold text-emerald-600 dark:text-emerald-400">{selectedCitation.effectiveDate}</p>
                  </div>
                )}
                {selectedCitation.publicationDate && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Publication Date:</span>
                    <p className="font-semibold text-slate-700 dark:text-slate-300">{selectedCitation.publicationDate}</p>
                  </div>
                )}
                {safeHttpUrl(selectedCitation.sourceUrl) && (
                  <div className="col-span-2">
                    <span className="text-slate-500 dark:text-slate-400">Official Website:</span>
                    <a
                      href={safeHttpUrl(selectedCitation.sourceUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center space-x-1 text-sky-600 dark:text-sky-400 hover:underline truncate font-medium mt-0.5"
                    >
                      <span className="truncate">{selectedCitation.sourceUrl}</span>
                      <ExternalLink className="w-3 h-3 flex-shrink-0" />
                    </a>
                  </div>
                )}
              </div>

              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-1">Retrieved Excerpt:</span>
                <div className="bg-slate-50 dark:bg-slate-950/80 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-700 dark:text-slate-300 leading-relaxed max-h-48 overflow-y-auto">
                  {selectedCitation.excerpt}
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setSelectedCitation(null)}
                className="px-4 py-2 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-sm font-medium rounded-xl text-slate-800 dark:text-white transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
