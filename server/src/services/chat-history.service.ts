import { SupabaseClient } from '@supabase/supabase-js';
import { ChatHistoryInput } from './gemini-rag.service.js';

export const MAX_RECENT_WINDOW_MESSAGES = 14;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ChatRecord {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface MessageRecord {
  id: string;
  chat_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  metadata: Record<string, any> | null;
  created_at: string;
}

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function deriveChatTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New Chat';
  return clean.length > 56 ? `${clean.slice(0, 56).trim()}...` : clean;
}

export class ChatHistoryService {
  static async listChats(
    db: SupabaseClient,
    userId: string,
    searchQuery?: string
  ): Promise<ChatRecord[]> {
    const { data, error } = await db
      .from('chats')
      .select('id, user_id, title, created_at, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(200);

    if (error) {
      throw new Error(`Failed to fetch conversations: ${error.message}`);
    }

    const chats = (data || []) as ChatRecord[];
    const q = (searchQuery || '').trim().toLowerCase();
    if (!q) return chats;

    const titleMatches = new Set(
      chats.filter((c) => c.title.toLowerCase().includes(q)).map((c) => c.id)
    );

    const { data: msgMatches } = await db
      .from('messages')
      .select('chat_id')
      .eq('user_id', userId)
      .ilike('content', `%${q.replace(/[%_\\]/g, '\\$&')}%`)
      .limit(100);

    for (const row of msgMatches || []) {
      if (row?.chat_id) titleMatches.add(row.chat_id);
    }

    return chats.filter((c) => titleMatches.has(c.id));
  }

  static async createChat(
    db: SupabaseClient,
    userId: string,
    title?: string
  ): Promise<ChatRecord> {
    const safeTitle =
      typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'New Chat';
    const now = new Date().toISOString();

    const { data, error } = await db
      .from('chats')
      .insert({
        user_id: userId,
        title: safeTitle,
        created_at: now,
        updated_at: now,
      })
      .select('id, user_id, title, created_at, updated_at')
      .single();

    if (error || !data) {
      throw new Error(`Failed to create conversation: ${error?.message || 'Unknown error'}`);
    }
    return data as ChatRecord;
  }

  static async getOwnedChat(
    db: SupabaseClient,
    userId: string,
    chatId: string
  ): Promise<ChatRecord | null> {
    if (!isValidUuid(chatId)) return null;

    const { data, error } = await db
      .from('chats')
      .select('id, user_id, title, created_at, updated_at')
      .eq('id', chatId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) return null;
    return data as ChatRecord;
  }

  static async getChatWithMessages(
    db: SupabaseClient,
    userId: string,
    chatId: string
  ): Promise<{ chat: ChatRecord; messages: MessageRecord[] } | null> {
    const chat = await this.getOwnedChat(db, userId, chatId);
    if (!chat) return null;

    const { data: msgs, error } = await db
      .from('messages')
      .select('id, chat_id, user_id, role, content, metadata, created_at')
      .eq('chat_id', chatId)
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .limit(200);

    if (error) {
      throw new Error(`Failed to load conversation messages: ${error.message}`);
    }

    return {
      chat,
      messages: (msgs || []) as MessageRecord[],
    };
  }

  static async renameChat(
    db: SupabaseClient,
    userId: string,
    chatId: string,
    newTitle: string
  ): Promise<ChatRecord | null> {
    if (!isValidUuid(chatId)) return null;
    const trimmed = newTitle.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!trimmed) {
      throw new Error('Conversation title cannot be empty.');
    }

    const { data, error } = await db
      .from('chats')
      .update({
        title: trimmed,
        updated_at: new Date().toISOString(),
      })
      .eq('id', chatId)
      .eq('user_id', userId)
      .select('id, user_id, title, created_at, updated_at')
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to rename conversation: ${error.message}`);
    }
    return (data as ChatRecord | null) || null;
  }

  static async deleteChat(
    db: SupabaseClient,
    userId: string,
    chatId: string
  ): Promise<boolean> {
    const chat = await this.getOwnedChat(db, userId, chatId);
    if (!chat) return false;

    const { error: msgErr } = await db
      .from('messages')
      .delete()
      .eq('chat_id', chatId)
      .eq('user_id', userId);

    if (msgErr) {
      throw new Error(`Failed to delete conversation messages: ${msgErr.message}`);
    }

    const { error: chatErr } = await db
      .from('chats')
      .delete()
      .eq('id', chatId)
      .eq('user_id', userId);

    if (chatErr) {
      throw new Error(`Failed to delete conversation: ${chatErr.message}`);
    }

    return true;
  }

  static async deleteAllChats(db: SupabaseClient, userId: string): Promise<void> {
    const { error: msgErr } = await db.from('messages').delete().eq('user_id', userId);
    if (msgErr) {
      throw new Error(`Failed to delete conversation messages: ${msgErr.message}`);
    }

    const { error: chatErr } = await db.from('chats').delete().eq('user_id', userId);
    if (chatErr) {
      throw new Error(`Failed to delete conversations: ${chatErr.message}`);
    }
  }

  /**
   * Loads only a bounded recent window of messages from PostgreSQL for Gemini conversational context.
   */
  static async getRecentHistoryWindow(
    db: SupabaseClient,
    userId: string,
    chatId: string,
    windowSize: number = MAX_RECENT_WINDOW_MESSAGES
  ): Promise<ChatHistoryInput[]> {
    const { data, error } = await db
      .from('messages')
      .select('role, content, metadata, created_at')
      .eq('chat_id', chatId)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(windowSize);

    if (error) {
      throw new Error(`Failed to retrieve recent conversation window: ${error.message}`);
    }

    const chronological = [...(data || [])]
      .reverse()
      .filter((m: any) => !m?.metadata?.blocked);
    return chronological.map((m: any) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: String(m.content || '') }],
    }));
  }

  static async saveTurn(
    db: SupabaseClient,
    userId: string,
    chat: ChatRecord,
    params: {
      userContent: string;
      userMetadata?: Record<string, any>;
      assistantContent: string;
      assistantMetadata?: Record<string, any>;
      autoGenerateTitle?: boolean;
    }
  ): Promise<{ chatTitle: string }> {
    const nowMs = Date.now();
    const userCreatedAt = new Date(nowMs).toISOString();
    // Ensure deterministic ordering (+1ms) even on simultaneous batch insert
    const assistantCreatedAt = new Date(nowMs + 1).toISOString();

    const { error: insertErr } = await db.from('messages').insert([
      {
        chat_id: chat.id,
        user_id: userId,
        role: 'user',
        content: params.userContent,
        metadata: params.userMetadata || {},
        created_at: userCreatedAt,
      },
      {
        chat_id: chat.id,
        user_id: userId,
        role: 'assistant',
        content: params.assistantContent,
        metadata: params.assistantMetadata || {},
        created_at: assistantCreatedAt,
      },
    ]);

    if (insertErr) {
      throw new Error(`Failed to save chat messages: ${insertErr.message}`);
    }

    const shouldAutoTitle =
      params.autoGenerateTitle !== false && (!chat.title || chat.title === 'New Chat');
    const nextTitle = shouldAutoTitle ? deriveChatTitle(params.userContent) : chat.title;

    const { error: updateErr } = await db
      .from('chats')
      .update({
        title: nextTitle,
        updated_at: assistantCreatedAt,
      })
      .eq('id', chat.id)
      .eq('user_id', userId);

    if (updateErr) {
      throw new Error(`Failed to update chat timestamp/title: ${updateErr.message}`);
    }

    return { chatTitle: nextTitle };
  }
}
