import crypto from 'crypto';
import path from 'path';
import zlib from 'zlib';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { getEnv } from '../config/runtime-env.js';
import { validateUploadSecurity } from '../utils/upload-security.js';
import { PdfParserService } from './pdf-parser.service.js';

const CHAT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3-flash-preview'];
const attachmentModelCooldownUntil = new Map<string, number>();
const MAX_EXTRACTED_CHARS = 400000;

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'pdf' | 'image' | 'text' | 'document' | 'media' | 'binary';
  extractedText: string;
  truncated?: boolean;
}

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.xml',
  '.yaml', '.yml', '.log', '.css', '.scss', '.js', '.jsx',
  '.mjs', '.cjs', '.ts', '.tsx', '.py', '.java', '.c', '.cpp', '.h', '.cs',
  '.go', '.rs', '.rb', '.sql', '.env', '.ini', '.toml', '.conf',
]);

const OFFICE_EXTENSIONS = new Set(['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp']);
const IMAGE_EXTENSIONS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};
const MEDIA_EXTENSIONS: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function clampText(text: string): { text: string; truncated: boolean } {
  const cleaned = text.trim();
  if (cleaned.length <= MAX_EXTRACTED_CHARS) {
    return { text: cleaned, truncated: false };
  }
  return {
    text: `${cleaned.slice(0, MAX_EXTRACTED_CHARS)}\n\n[Note: File content truncated to ${MAX_EXTRACTED_CHARS.toLocaleString()} characters to fit chat context.]`,
    truncated: true,
  };
}

function isLikelyTextBuffer(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  if (sample.length === 0) return false;
  let controlCount = 0;
  for (const byte of sample) {
    if (byte === 0) return false; // binary NUL byte
    if (byte < 9 || (byte > 13 && byte < 32)) controlCount++;
  }
  return controlCount / sample.length < 0.05;
}

async function runGeminiInline(
  buffer: Buffer,
  mimeType: string,
  prompt: string,
  allowEmpty = false
): Promise<string> {
  const apiKey = getEnv('GEMINI_API_KEY');
  if (!apiKey || apiKey === 'MISSING_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured for multimodal file extraction.');
  }

  // Gemini inlineData is reliable up to ~15MB raw (20MB base64 request limit)
  if (buffer.length > 15 * 1024 * 1024) {
    throw new Error('Uploaded file exceeds the 15MB inline multimodal analysis limit.');
  }

  const baseMimeType = mimeType.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
  const genAI = new GoogleGenerativeAI(apiKey);
  const inlinePart = {
    inlineData: {
      data: buffer.toString('base64'),
      mimeType: baseMimeType,
    },
  };

  let lastErr: any = null;
  const now = Date.now();
  for (const modelName of CHAT_MODELS) {
    if ((attachmentModelCooldownUntil.get(modelName) || 0) > now) continue;
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent([prompt, inlinePart]);
      const text = result.response.text().trim();
      if (text || allowEmpty) return text;
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || '');
      if ((err?.status === 429 || /429|Too Many Requests/i.test(msg)) && /PerDay|retryDelay":"[0-9]{3,}s/i.test(msg)) {
        attachmentModelCooldownUntil.set(modelName, Date.now() + 10 * 60_000);
      }
      console.warn(`[ChatAttachmentService] Model ${modelName} multimodal call failed: ${err.message}`);
    }
  }

  throw lastErr || new Error('Could not extract content from uploaded media.');
}

async function extractWithGeminiMultimodal(
  buffer: Buffer,
  mimeType: string,
  fileName: string,
  kindLabel: string
): Promise<string> {
  const prompt = `Extract all useful information from this uploaded ${kindLabel} ("${fileName}") so the user can ask detailed follow-up questions about it.
- Transcribe any visible or spoken text (English, Hindi, Hinglish, or any language), numbers, tables, labels, charts, or code accurately.
- If it is non-speech audio (tones, music, ambient sound), describe what is heard.
- Briefly describe key visual/structural details if it is an image or document layout.
- Preserve exact figures and wording without inventing anything.`;

  return runGeminiInline(buffer, mimeType, prompt);
}

function decodeXmlText(xml: string): string {
  const withBreaks = xml
    .replace(/<\/(?:w:p|w:tr|a:p|text:p|row|si|p)>/gi, '\n')
    .replace(/<(?:w:tab|w:br|br)\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  return withBreaks
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isTargetOfficeXmlEntry(name: string): boolean {
  const lower = name.toLowerCase();
  if (!lower.endsWith('.xml')) return false;
  return (
    lower.startsWith('word/document') ||
    lower.startsWith('word/header') ||
    lower.startsWith('word/footer') ||
    lower === 'xl/sharedstrings.xml' ||
    lower.startsWith('xl/worksheets/sheet') ||
    lower.startsWith('ppt/slides/slide') ||
    lower === 'content.xml'
  );
}

/**
 * Pure-Node ZIP Central Directory + XML text extractor for .docx/.xlsx/.pptx/.odt (zero external runtime dependency).
 */
export function extractOfficeXmlText(buffer: Buffer): string {
  const minEocdOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minEocdOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP/Office archive (EOCD signature not found).');
  }

  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const cdEnd = Math.min(buffer.length, cdOffset + cdSize);

  const entries: Array<{ name: string; method: number; compressedSize: number; localOffset: number }> = [];
  let pos = cdOffset;
  while (pos + 46 <= cdEnd && buffer.readUInt32LE(pos) === 0x02014b50) {
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const fileNameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString('utf8', pos + 46, pos + 46 + fileNameLen);

    if (isTargetOfficeXmlEntry(name)) {
      entries.push({ name, method, compressedSize, localOffset });
    }
    pos += 46 + fileNameLen + extraLen + commentLen;
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const extractedParts: string[] = [];
  for (const entry of entries.slice(0, 40)) {
    if (entry.localOffset + 30 > buffer.length || buffer.readUInt32LE(entry.localOffset) !== 0x04034b50) {
      continue;
    }
    const lhNameLen = buffer.readUInt16LE(entry.localOffset + 26);
    const lhExtraLen = buffer.readUInt16LE(entry.localOffset + 28);
    const dataStart = entry.localOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buffer.length) continue;

    const compressed = buffer.subarray(dataStart, dataEnd);
    let rawXmlBuffer: Buffer;
    if (entry.method === 0) {
      rawXmlBuffer = compressed;
    } else if (entry.method === 8) {
      rawXmlBuffer = zlib.inflateRawSync(compressed, { maxOutputLength: 5 * 1024 * 1024 });
    } else {
      continue;
    }

    const text = decodeXmlText(rawXmlBuffer.toString('utf8'));
    if (text) {
      extractedParts.push(text);
    }
  }

  return extractedParts.join('\n\n').trim();
}

export class ChatAttachmentService {
  /**
   * Transcribes spoken-word microphone audio (English, Hindi, Hinglish) to plain text.
   */
  static async transcribeSpeechAudio(buffer: Buffer, mimeType: string): Promise<string> {
    if (!buffer || buffer.length === 0) {
      throw new Error('Recorded audio is empty.');
    }

    const prompt = `Transcribe the spoken words in this audio recording verbatim into plain text (keep English, Hindi, or Hinglish exactly as spoken).
Return ONLY the spoken words with no commentary, quotes, or timestamps. If no clear speech is audible, return an empty string.`;

    return runGeminiInline(buffer, mimeType || 'audio/webm', prompt, true);
  }

  /**
   * Extracts searchable, follow-up-ready text context from any uploaded file.
   */
  static async extractAttachment(file: {
    buffer: Buffer;
    originalname: string;
    mimetype: string;
  }): Promise<ChatAttachment> {
    const validated = validateUploadSecurity(file, { mode: 'attachment' });
    const fileName = validated.safeFileName;
    const ext = path.extname(fileName).toLowerCase();
    let mimeType = validated.verifiedImageMime || (file.mimetype || 'application/octet-stream').toLowerCase();
    if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    if (mimeType === 'application/octet-stream' && IMAGE_EXTENSIONS[ext]) {
      mimeType = IMAGE_EXTENSIONS[ext];
    } else if (mimeType === 'application/octet-stream' && MEDIA_EXTENSIONS[ext]) {
      mimeType = MEDIA_EXTENSIONS[ext];
    }

    const id = crypto.randomUUID();
    const sizeBytes = file.buffer.length;

    if (sizeBytes === 0) {
      throw new Error(`Uploaded file "${fileName}" is empty.`);
    }

    // 1. PDF (digital or scanned via OCR, with Gemini PDF fallback)
    if (ext === '.pdf' || mimeType === 'application/pdf') {
      let rawText = '';
      try {
        const parsed = await PdfParserService.parsePdf(file.buffer, fileName);
        if (parsed.pages.length > 0) {
          rawText = parsed.pages.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
        }
      } catch (pdfErr: any) {
        console.warn(`[ChatAttachmentService] PDF parser failed for ${fileName}, trying Gemini fallback:`, pdfErr.message);
      }

      if (rawText.trim().length < 20) {
        try {
          rawText = await extractWithGeminiMultimodal(file.buffer, 'application/pdf', fileName, 'PDF document');
        } catch (fallbackErr: any) {
          if (!rawText.trim()) {
            rawText = `PDF file "${fileName}" (${sizeBytes} bytes) was uploaded, but no readable text could be extracted (${fallbackErr.message}).`;
          }
        }
      }

      const clamped = clampText(rawText);
      return { id, fileName, mimeType: 'application/pdf', sizeBytes, kind: 'pdf', extractedText: clamped.text, truncated: clamped.truncated };
    }

    // 2. Images
    if (mimeType.startsWith('image/') || ext in IMAGE_EXTENSIONS) {
      const resolvedMime = mimeType.startsWith('image/') ? mimeType : IMAGE_EXTENSIONS[ext];
      let rawText = '';
      try {
        rawText = await extractWithGeminiMultimodal(file.buffer, resolvedMime, fileName, 'image');
      } catch (imgErr: any) {
        rawText = `Image "${fileName}" (${resolvedMime}, ${sizeBytes} bytes) was uploaded, but visual extraction failed: ${imgErr.message}`;
      }
      const clamped = clampText(rawText);
      return { id, fileName, mimeType: resolvedMime, sizeBytes, kind: 'image', extractedText: clamped.text, truncated: clamped.truncated };
    }

    // 3. Audio / Video
    if (mimeType.startsWith('audio/') || mimeType.startsWith('video/') || ext in MEDIA_EXTENSIONS) {
      const resolvedMime = (mimeType.startsWith('audio/') || mimeType.startsWith('video/')) ? mimeType : MEDIA_EXTENSIONS[ext];
      let rawText = '';
      try {
        rawText = await extractWithGeminiMultimodal(file.buffer, resolvedMime, fileName, 'media file');
      } catch (mediaErr: any) {
        rawText = `Media file "${fileName}" (${resolvedMime}, ${sizeBytes} bytes) was uploaded, but transcription/analysis failed: ${mediaErr.message}`;
      }
      const clamped = clampText(rawText);
      return { id, fileName, mimeType: resolvedMime, sizeBytes, kind: 'media', extractedText: clamped.text, truncated: clamped.truncated };
    }

    // 4. Office documents (.docx, .xlsx, .pptx, .odt, etc.)
    if (OFFICE_EXTENSIONS.has(ext)) {
      let rawText = '';
      try {
        rawText = extractOfficeXmlText(file.buffer);
      } catch (officeErr: any) {
        console.warn(`[ChatAttachmentService] Office extraction failed for ${fileName}:`, officeErr.message);
      }
      if (!rawText) {
        rawText = `Document "${fileName}" (${sizeBytes} bytes) was uploaded, but readable text could not be extracted from this ${ext} file.`;
      }
      const clamped = clampText(rawText);
      return { id, fileName, mimeType, sizeBytes, kind: 'document', extractedText: clamped.text, truncated: clamped.truncated };
    }

    // 5. Plain text, code, CSV, JSON, Markdown, or text-like buffers
    if (mimeType.startsWith('text/') || TEXT_EXTENSIONS.has(ext) || mimeType === 'application/json' || isLikelyTextBuffer(file.buffer)) {
      const decoded = file.buffer.toString('utf8');
      const clamped = clampText(decoded);
      return { id, fileName, mimeType, sizeBytes, kind: 'text', extractedText: clamped.text, truncated: clamped.truncated };
    }

    // 6. Unknown binary fallback (never throw 500 on arbitrary upload)
    const asciiStrings = (file.buffer.toString('latin1').match(/[\x20-\x7E]{5,}/g) || []).slice(0, 100).join('\n');
    const summary = asciiStrings
      ? `Binary file "${fileName}" (${mimeType}, ${sizeBytes} bytes). Readable metadata/strings:\n${asciiStrings}`
      : `Binary file "${fileName}" (${mimeType}, ${sizeBytes} bytes) was uploaded, but contains no readable text.`;
    const clamped = clampText(summary);
    return { id, fileName, mimeType, sizeBytes, kind: 'binary', extractedText: clamped.text, truncated: clamped.truncated };
  }
}
