import crypto from 'node:crypto';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { getEnv } from '../../server/src/config/runtime-env.js';
import type { ParsedPage, ParsedPdfDocument } from '../../server/src/types/index.js';

const PDF_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3-flash-preview'];

export class PdfParserService {
  static computeHash(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  static cleanText(text: string): string {
    return text
      .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]+$/gm, '')
      .trim();
  }

  static async parsePdf(buffer: Buffer, fileName: string): Promise<ParsedPdfDocument> {
    const fileHash = this.computeHash(buffer);
    const apiKey = getEnv('GEMINI_API_KEY');
    if (!apiKey || apiKey === 'MISSING_API_KEY') {
      throw new Error('GEMINI_API_KEY is required to extract PDF text in Workers mode.');
    }
    if (buffer.length > 15 * 1024 * 1024) {
      throw new Error(`PDF "${fileName}" exceeds the 15MB Cloudflare Workers inline extraction limit.`);
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const inlinePart = {
      inlineData: {
        data: Buffer.from(buffer).toString('base64'),
        mimeType: 'application/pdf',
      },
    };
    const prompt = `Extract all text, tables, fee numbers, and clauses from this PDF ("${fileName}") verbatim.
Prefix each page with "--- PAGE <number> ---" on its own line. Preserve exact wording and figures.`;

    let extracted = '';
    let lastError: any = null;
    for (const modelName of PDF_MODELS) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.generateContent([prompt, inlinePart]);
        extracted = result.response.text().trim();
        if (extracted) break;
      } catch (err: any) {
        lastError = err;
      }
    }

    if (!extracted) {
      throw new Error(lastError?.message || `Could not extract text from PDF "${fileName}".`);
    }

    const pages: ParsedPage[] = [];
    const markerRegex = /(?:^|\n)---\s*PAGE\s+(\d+)\s*---\s*\n/gi;
    const matches = [...extracted.matchAll(markerRegex)];

    if (matches.length > 0) {
      for (let i = 0; i < matches.length; i++) {
        const pageNumber = Number(matches[i][1]) || i + 1;
        const start = (matches[i].index ?? 0) + matches[i][0].length;
        const end = i + 1 < matches.length ? (matches[i + 1].index ?? extracted.length) : extracted.length;
        const cleaned = this.cleanText(extracted.slice(start, end));
        if (cleaned) {
          pages.push({ pageNumber, text: cleaned });
        }
      }
    }

    if (pages.length === 0) {
      const cleaned = this.cleanText(extracted);
      if (cleaned) pages.push({ pageNumber: 1, text: cleaned });
    }

    return {
      fileHash,
      fileName,
      fileSizeBytes: buffer.length,
      totalPages: Math.max(pages.length, 1),
      pages,
      fullText: pages.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n'),
    };
  }
}
