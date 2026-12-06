import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const apiKey = process.env.GEMINI_API_KEY;

if (!apiKey) {
  console.warn('⚠️ [Embedding Service] GEMINI_API_KEY is not defined in environment variables.');
}

const genAI = new GoogleGenerativeAI(apiKey || 'MISSING_API_KEY');
// Using gemini-embedding-001 with 768 dimensions output
const embeddingModel = genAI.getGenerativeModel({ model: 'gemini-embedding-001' });

export class EmbeddingService {
  /**
   * Generates a 768-dimensional dense vector for a single search query or chunk
   */
  static async embedText(text: string): Promise<number[]> {
    if (!apiKey) {
      throw new Error(
        'Gemini API Key missing. Please set GEMINI_API_KEY in your .env file to generate embeddings.'
      );
    }

    const cleanInput = text.trim();
    if (!cleanInput) {
      throw new Error('Cannot embed empty text.');
    }

    let retries = 4;
    let delayMs = 1500;

    while (retries > 0) {
      try {
        const result = await (embeddingModel as any).embedContent({
          content: { parts: [{ text: cleanInput }] },
          outputDimensionality: 768,
        });
        const values = result.embedding?.values;

        if (!values || values.length !== 768) {
          throw new Error(
            `Unexpected embedding dimension: expected 768, received ${values?.length}`
          );
        }

        return values;
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (/PerDay|retry in \d+h/i.test(msg)) {
          throw new Error(`Gemini Embedding daily quota exceeded: ${msg}`);
        }
        retries--;
        if (retries === 0) {
          throw new Error(`Gemini Embedding API failed: ${msg}`);
        }
        const retryMatch = msg.match(/retry in (\d+(?:\.\d+)?)s/i);
        const waitMs = Math.min(65000, retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) + 1500 : delayMs);
        console.warn(`[EmbeddingService] Rate limit or transient error, retrying in ${waitMs}ms...`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        delayMs *= 2;
      }
    }

    throw new Error('Failed to generate embedding after retries.');
  }

  /**
   * Batch embeds multiple text chunks using Gemini batchEmbedContents (up to 50 chunks per HTTP call)
   */
  static async batchEmbedChunks(
    texts: string[],
    batchSize = 50
  ): Promise<number[][]> {
    if (!apiKey) {
      throw new Error('Gemini API Key missing. Please set GEMINI_API_KEY in your .env file.');
    }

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
