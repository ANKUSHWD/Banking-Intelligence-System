import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Loader2,
  Minimize2,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { PageContextInfo } from './CardDetailPage';
import { useAuth } from '../contexts/AuthContext.js';
import { safeHttpUrl } from '../lib/url.js';
import { formatApiError, isNetworkError, safeReadJson } from '../lib/http.js';
import { useTranslation } from '../lib/i18n.js';

interface PopupCitation {
  bankName: string;
  productName: string;
  pageNumber: number;
  sourceUrl?: string | null;
}

interface PopupMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: PopupCitation[];
}

interface FloatingAskBankIQProps {
  pageContext: PageContextInfo;
  openSignal?: { nonce: number; prompt?: string } | null;
}

export const FloatingAskBankIQ: React.FC<FloatingAskBankIQProps> = ({
  pageContext,
  openSignal,
}) => {
  const { getAccessToken } = useAuth();
  const { t, lang, preference } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<PopupMessage[]>([]);
  const lastContextKeyRef = useRef<string>('');
  const lastSignalNonceRef = useRef<number>(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  const contextKey = `${pageContext.view}|${pageContext.bankName || ''}|${pageContext.productName || ''}`;

  // Reset intro greeting smoothly when switching to a different card/page while preserving active conversation on same card
  useEffect(() => {
    if (lastContextKeyRef.current !== contextKey) {
      lastContextKeyRef.current = contextKey;
      streamAbortRef.current?.abort();
      setMessages([]);
      setLoading(false);
    }
  }, [contextKey]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
    };
  }, []);

  // Handle external trigger from "Ask BankIQ AI" hero button
  useEffect(() => {
    if (!openSignal || openSignal.nonce === lastSignalNonceRef.current) return;
    lastSignalNonceRef.current = openSignal.nonce;
    setIsOpen(true);
    if (openSignal.prompt && openSignal.prompt.trim()) {
      void sendQuestion(openSignal.prompt.trim());
    } else {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [openSignal]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: loading ? 'auto' : 'smooth' });
    }
  }, [messages, isOpen, loading]);

  const contextLabel = pageContext.productName
    ? `${pageContext.bankName} · ${pageContext.productName}`
    : pageContext.view === 'cards'
    ? 'Card Explorer Screen'
    : pageContext.view === 'loans'
    ? 'Loan Intelligence Calculator'
    : pageContext.view === 'documents'
    ? 'Document Analyzer & Knowledge Base'
    : 'BankIQ Assistant Workspace';

  const sendQuestion = async (overrideText?: string) => {
    const question = (overrideText ?? input).trim();
    if (!question || loading) return;

    const history = messages
      .filter((m) => m.content.trim().length > 0)
      .map((m) => ({
        role: m.role === 'user' ? ('user' as const) : ('model' as const),
        parts: [{ text: m.content }],
      }));

    const userMsg: PopupMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: question,
    };
    const assistantId = `a_${Date.now() + 1}`;
    const assistantMsg: PopupMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      citations: [],
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    if (!overrideText) setInput('');
    setLoading(true);
    requestAnimationFrame(() => inputRef.current?.focus());

    const payload = {
      question,
      history,
      pageContext,
      persist: false,
      preferredLanguage: preference,
    };

    const token = await getAccessToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    streamAbortRef.current?.abort();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    try {
      const response = await fetch('/api/chat/stream', {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(payload),
      });

      if (!response.ok || !response.body) {
        const errJson = await safeReadJson(response);
        throw new Error(formatApiError(response, errJson, 'Stream unavailable'));
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let didReceiveText = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          let data: any;
          try {
            data = JSON.parse(trimmed.slice(6));
          } catch {
            continue;
          }

          if (data.type === 'error') {
            throw new Error(data.error || 'Assistant stream failed.');
          } else if (data.type === 'metadata') {
            const cits: PopupCitation[] = Array.isArray(data.citations) ? data.citations : [];
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, citations: cits } : m))
            );
          } else if (data.type === 'token' && typeof data.text === 'string' && data.text.length > 0) {
            didReceiveText = true;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + data.text } : m
              )
            );
          }
        }
      }

      if (!didReceiveText) {
        throw new Error('Server returned an empty response stream.');
      }
    } catch (streamErr: any) {
      if (streamErr?.name === 'AbortError' || controller.signal.aborted) return;
      if (isNetworkError(streamErr)) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: 'You appear to be offline. Check your internet connection and try again.' }
              : m
          )
        );
        return;
      }
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify(payload),
        });
        const json = await safeReadJson(res);
        const replyText = res.ok
          ? json?.answer || 'The server returned an empty response. Please try asking again.'
          : formatApiError(res, json, 'Could not retrieve answer.');
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: replyText,
                  citations: Array.isArray(json?.citations) ? json.citations : [],
                }
              : m
          )
        );
      } catch (err: any) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: isNetworkError(err)
                    ? 'You appear to be offline. Check your internet connection and try again.'
                    : err?.message || 'Unable to connect to BankIQ AI right now.',
                }
              : m
          )
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`fixed right-4 sm:right-5 z-50 flex flex-col items-end ${
        pageContext.view === 'chat' ? 'bottom-24' : 'bottom-5'
      }`}
    >
      {isOpen && (
        <div
          role="dialog"
          aria-label="Ask BankIQ Context Assistant"
          className="mb-3 w-[calc(100vw-2rem)] sm:w-[400px] h-[min(480px,calc(100dvh-11rem))] sm:h-[520px] sm:max-h-[78vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Popup Header */}
          <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-bold">
                <Sparkles className="w-4 h-4 text-blue-400 shrink-0" />
                <span>{t.popup.askBankIQ}</span>
              </div>
              <p className="text-[11px] text-slate-300 truncate mt-0.5" title={contextLabel}>
                {t.popup.scanned} {contextLabel}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {messages.length > 0 && (
                <button
                  onClick={() => setMessages([])}
                  title={t.common.cancel}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={() => setIsOpen(false)}
                title={t.common.close}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div aria-live="polite" className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50 dark:bg-slate-950">
            {messages.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                  {t.popup.introTitle}
                </div>
                <p className="leading-relaxed">
                  {lang === 'Hindi' ? (
                    <>आपकी सक्रिय स्क्रीन (<strong>{contextLabel}</strong>) स्कैन कर ली गई है। कोई भी प्रश्न पूछें — मैं सत्यापित बैंक दस्तावेज़ों और आरबीआई नियमों के अनुसार उत्तर दूंगा।</>
                  ) : lang === 'Hinglish' ? (
                    <>Maine aapki active screen (<strong>{contextLabel}</strong>) scan kar li hai. Kuch bhi poochhein — main verified bank docs aur RBI rules ke hisaab se jawab doonga.</>
                  ) : (
                    <>I&apos;ve scanned your active screen (<strong>{contextLabel}</strong>). Ask anything — I&apos;ll answer from verified bank documents and clearly distinguish bank terms from general RBI rules.</>
                  )}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(pageContext.productName
                    ? lang === 'Hindi'
                      ? [
                          `${pageContext.productName} के मुख्य शुल्क और अपवाद समझाएं`,
                          `बैंक की शर्तों बनाम आरबीआई नियमों की जांच करें`,
                          `इस कार्ड के लिए कौन पात्र है?`,
                        ]
                      : lang === 'Hinglish'
                      ? [
                          `${pageContext.productName} ke key fees aur exclusions batayein`,
                          `RBI liability rules vs bank terms check karein`,
                          `Is card ke liye eligibility kya hai?`,
                        ]
                      : [
                          `Explain ${pageContext.productName} key fees & exclusions`,
                          `Check RBI liability rules vs bank terms`,
                          `Who is eligible for this card?`,
                        ]
                    : [
                        lang === 'Hindi' ? 'इस स्क्रीन की मुख्य जानकारी समझाएं' : lang === 'Hinglish' ? 'Is screen ki jankari explain karein' : `Explain what's on this screen`,
                      ]
                  ).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendQuestion(q)}
                      className="text-left text-[11px] font-medium px-2.5 py-1.5 rounded-xl bg-blue-50 dark:bg-sky-500/15 hover:bg-blue-100 dark:hover:bg-sky-500/25 text-blue-700 dark:text-sky-300 transition-colors cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${
                    m.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-blue-600 text-white rounded-br-sm'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-bl-sm shadow-xs'
                    }`}
                  >
                    {m.content ? (
                      m.role === 'assistant' ? (
                        <div className="space-y-1">
                          {m.content.split('\n').map((line, li) => {
                            const t = line.trim();
                            if (!t || t === '---') return <div key={li} className="h-1" />;
                            const clean = t
                              .replace(/^#{1,4}\s*/, '')
                              .replace(/\*\*(.*?)\*\*/g, '$1')
                              .replace(/^\*\s+/, '• ');
                            const isHeading = /^#{1,4}\s+/.test(t);
                            return (
                              <p key={li} className={isHeading ? 'font-bold text-slate-900 dark:text-white mt-1' : ''}>
                                {clean}
                              </p>
                            );
                          })}
                        </div>
                      ) : (
                        m.content
                      )
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        {t.popup.checkingDocs}
                      </span>
                    )}

                    {m.role === 'assistant' && m.citations && m.citations.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-1">
                        {Array.from(
                          new Map(
                            m.citations.map((c) => [`${c.bankName}|${c.productName}|${c.pageNumber}`, c])
                          ).values()
                        )
                          .slice(0, 3)
                          .map((c, idx) =>
                            safeHttpUrl(c.sourceUrl) ? (
                              <a
                                key={idx}
                                href={safeHttpUrl(c.sourceUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
                              >
                                {c.bankName} p.{c.pageNumber}
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            ) : (
                              <span
                                key={idx}
                                className="text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                              >
                                {c.bankName} · {c.productName} p.{c.pageNumber}
                              </span>
                            )
                          )}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input + Required Disclaimer Footer */}
          <div className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 p-3 shrink-0 space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion();
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                maxLength={4000}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                aria-label={t.popup.placeholder}
                placeholder={t.popup.placeholder}
                className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-500 dark:placeholder-slate-400 focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-900"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                className="p-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white transition-colors"
                aria-label={t.popup.askBankIQ}
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </form>
            <p className="text-[10px] text-slate-600 dark:text-slate-400 text-center leading-tight">
              {t.popup.footerDisclaimer}
            </p>
          </div>
        </div>
      )}

      {/* Floating Bottom-Right Trigger Button */}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-label={isOpen ? t.popup.closeBankIQ : t.popup.askBankIQ}
        onClick={() => {
          setIsOpen((prev) => !prev);
          if (!isOpen) requestAnimationFrame(() => inputRef.current?.focus());
        }}
        className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold shadow-xl border border-slate-700 transition-transform active:scale-95"
      >
        {isOpen ? (
          <>
            <X className="w-4 h-4 text-slate-300" />
            <span>{t.popup.closeBankIQ}</span>
          </>
        ) : (
          <>
            <Sparkles className="w-4 h-4 text-blue-400" />
            <span>{t.popup.askBankIQ}</span>
          </>
        )}
      </button>
    </div>
  );
};
