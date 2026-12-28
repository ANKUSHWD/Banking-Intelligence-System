import { GoogleGenerativeAI } from '@google/generative-ai';
import { getEnv } from '../config/runtime-env.js';
import { geminiEmbeddingBreaker } from '../utils/circuit-breaker.js';

let embeddingDailyCooldownUntil = 0;
let cachedEmbeddingKey = '';
let cachedEmbeddingModel: ReturnType<GoogleGenerativeAI['getGenerativeModel']> | null = null;
const MAX_QUERY_EMBEDDING_CACHE = 250;
const queryEmbeddingCache = new Map<string, number[]>();

function getEmbeddingModel() {
  const apiKey = getEnv('GEMINI_API_KEY');
  if (!apiKey || apiKey === 'MISSING_API_KEY') {
    throw new Error(
      'Gemini API Key missing. Please set GEMINI_API_KEY in your environment to generate embeddings.'
    );
  }
  if (!cachedEmbeddingModel || cachedEmbeddingKey !== apiKey) {
    const genAI = new GoogleGenerativeAI(apiKey);
    cachedEmbeddingModel = genAI.getGenerativeModel({ model: 'gemini-embedding-001' });
    cachedEmbeddingKey = apiKey;
  }
  return cachedEmbeddingModel;
}

export class EmbeddingService {
  /**
   * Generates a 768-dimensional dense vector for a single search query or chunk (with in-memory LRU cache)
   */
  static async embedText(text: string): Promise<number[]> {
    if (Date.now() < embeddingDailyCooldownUntil) {
      throw new Error('Gemini Embedding daily quota cooldown active.');
    }

    const cleanInput = text.trim();
    if (!cleanInput) {
      throw new Error('Cannot embed empty text.');
    }

    const cacheKey = cleanInput.toLowerCase();
    const cachedVec = queryEmbeddingCache.get(cacheKey);
    if (cachedVec) {
      // Refresh LRU order cleanly
      queryEmbeddingCache.delete(cacheKey);
      queryEmbeddingCache.set(cacheKey, cachedVec);
      return cachedVec;
    }

    const embeddingModel = getEmbeddingModel();

    let retries = 2;
    let delayMs = 600;

    return geminiEmbeddingBreaker.execute(async () => {
      while (retries > 0) {
        try {
          const result = await Promise.race([
            (embeddingModel as any).embedContent({
              content: { parts: [{ text: cleanInput }] },
              outputDimensionality: 768,
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Embedding API timeout (6s)')), 6000)
            ),
          ]);
          const values = result.embedding?.values;

          if (!values || values.length !== 768) {
            throw new Error(
              `Unexpected embedding dimension: expected 768, received ${values?.length}`
            );
          }

          if (queryEmbeddingCache.size >= MAX_QUERY_EMBEDDING_CACHE) {
            const oldestKey = queryEmbeddingCache.keys().next().value;
            if (oldestKey !== undefined) queryEmbeddingCache.delete(oldestKey);
          }
          queryEmbeddingCache.set(cacheKey, values);
          return values;
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (/PerDay|retry in \d+h/i.test(msg)) {
            embeddingDailyCooldownUntil = Date.now() + 10 * 60_000;
            throw new Error(`Gemini Embedding daily quota exceeded: ${msg}`);
          }
          retries--;
          if (retries === 0) {
            throw new Error(`Gemini Embedding API failed: ${msg}`);
          }
          const retryMatch = msg.match(/retry in (\d+(?:\.\d+)?)s/i);
          const waitMs = Math.min(3500, retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) + 400 : delayMs);
          console.warn(`[EmbeddingService] Rate limit or transient error, retrying in ${waitMs}ms...`);
          await new Promise((resolve) => setTimeout(resolve, waitMs));
          delayMs *= 2;
        }
      }

      throw new Error('Failed to generate embedding after retries.');
    });
  }

  /**
   * Batch embeds multiple text chunks using Gemini batchEmbedContents (up to 50 chunks per HTTP call)
   */
  static async batchEmbedChunks(
    texts: string[],
    batchSize = 50
  ): Promise<number[][]> {
    const embeddingModel = getEmbeddingModel();

    const effectiveBatchSize = Math.min(Math.max(batchSize, 1), 100);
    const embeddings: number[][] = [];

    for (let i = 0; i < texts.length; i += effectiveBatchSize) {
      const batch = texts.slice(i, i + effectiveBatchSize).map((t) => t.trim() || ' ');
      let batchVectors: number[][] | null = null;

      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          const resp = await (embeddingModel as any).batchEmbedContents({
            requests: batch.map((text) => ({
              model: 'models/gemini-embedding-001',
              content: { role: 'user', parts: [{ text }] },
              outputDimensionality: 768,
            })),
          });
          if (resp?.embeddings?.length === batch.length && resp.embeddings.every((e: any) => e?.values?.length === 768)) {
            batchVectors = resp.embeddings.map((e: any) => e.values);
            break;
          }
          throw new Error('Unexpected batchEmbedContents response shape.');
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (/PerDay|retry in \d+h/i.test(msg)) {
            embeddingDailyCooldownUntil = Date.now() + 10 * 60_000;
            throw new Error(`Gemini Embedding daily quota exceeded: ${msg}`);
          }
          const retryMatch = msg.match(/retry in (\d+(?:\.\d+)?)s/i);
          if (attempt < 4 && (msg.includes('429') || retryMatch)) {
            const waitMs = Math.min(65000, retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) + 1500 : attempt * 5000);
            console.warn(`[EmbeddingService] Batch rate limit (429), waiting ${waitMs}ms...`);
            await new Promise((resolve) => setTimeout(resolve, waitMs));
          } else {
            console.warn(`[EmbeddingService] batchEmbedContents fallback to sequential embedText: ${msg}`);
            break;
          }
        }
      }

      if (!batchVectors) {
        batchVectors = [];
        for (const text of batch) {
          batchVectors.push(await this.embedText(text));
          await new Promise((resolve) => setTimeout(resolve, 650));
        }
      }

      embeddings.push(...batchVectors);

      if (i + effectiveBatchSize < texts.length) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }

    return embeddings;
  }
}
