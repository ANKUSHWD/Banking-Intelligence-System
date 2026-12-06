import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createWorker } from 'tesseract.js';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { ParsedPage } from '../types/index.js';

const execFileAsync = promisify(execFile);
const apiKey = process.env.GEMINI_API_KEY;

interface RenderedPageImage {
  page_number: number;
  image_base64: string;
  width: number;
  height: number;
}

export class OcrService {
  /**
   * Determines if a parsed PDF lacks searchable digital text and requires OCR
   */
  static isScannedPdf(pages: ParsedPage[]): boolean {
    if (!pages || pages.length === 0) return true;
    const totalChars = pages.reduce((acc, p) => acc + (p.text?.trim().length || 0), 0);
    // If entire PDF has less than 60 characters across all pages, it is an image/scanned document
    return totalChars < 60;
  }

  /**
   * Renders PDF pages to base64 images using PyMuPDF helper script
   */
  static async renderPdfPagesToImages(pdfBuffer: Buffer): Promise<RenderedPageImage[]> {
    const tempDir = os.tmpdir();
    const tempFilePath = path.join(tempDir, `bankiq_ocr_${Date.now()}_${Math.random().toString(36).substring(7)}.pdf`);

    try {
      fs.writeFileSync(tempFilePath, pdfBuffer);

      const scriptPath = path.resolve(process.cwd(), 'scripts/render_pdf_pages.py');
      const fallbackScriptPath = path.resolve(process.cwd(), 'server/scripts/render_pdf_pages.py');
      const resolvedScript = fs.existsSync(scriptPath) ? scriptPath : fallbackScriptPath;

      const { stdout, stderr } = await execFileAsync('python', [resolvedScript, tempFilePath], {
        maxBuffer: 50 * 1024 * 1024, // 50MB buffer for high-res images
      });

      if (stderr && !stdout) {
        throw new Error(`PDF rendering script error: ${stderr}`);
      }

      const pages = JSON.parse(stdout) as RenderedPageImage[];
      return pages;
    } finally {
      if (fs.existsSync(tempFilePath)) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch {
          // ignore cleanup errors
        }
      }
    }
  }

  /**
   * Runs Tesseract OCR on rendered page images
   */
  static async performTesseractOcr(pageImages: RenderedPageImage[]): Promise<ParsedPage[]> {
    console.log(`[OcrService] Initializing Tesseract.js worker for ${pageImages.length} page(s)...`);
    const worker = await createWorker('eng');
    const parsedPages: ParsedPage[] = [];

    try {
      for (const page of pageImages) {
        console.log(`[OcrService] Running Tesseract OCR on Page #${page.page_number}...`);
        const imageBuffer = Buffer.from(page.image_base64, 'base64');
        const ret = await worker.recognize(imageBuffer);
        const text = ret.data.text.trim();

        if (text.length > 0) {
          parsedPages.push({
            pageNumber: page.page_number,
            text,
          });
        }
      }
    } finally {
      await worker.terminate();
    }

    return parsedPages;
  }

  /**
   * Fallback Gemini Vision OCR for complex multi-column banking layouts or noisy scans
   */
  static async performGeminiVisionOcr(pageImages: RenderedPageImage[]): Promise<ParsedPage[]> {
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not set for Gemini Vision OCR fallback.');
    }

    console.log(`[OcrService] Running Gemini Multimodal Vision OCR on ${pageImages.length} page(s)...`);
    const genAI = new GoogleGenerativeAI(apiKey);
    const visionModel = genAI.getGenerativeModel({ model: 'gemini-3.5-flash-lite' });
    const parsedPages: ParsedPage[] = [];

    for (const page of pageImages) {
      try {
        const prompt = `
You are an expert Optical Character Recognition (OCR) engine for Indian Banking Documents.
Extract all text, numbers, fee schedules, tables, terms, and clauses from this image exactly as written.
Do not summarize. Preserve the full content.
`;
        const imagePart = {
          inlineData: {
            data: page.image_base64,
            mimeType: 'image/png',
          },
        };

        const result = await visionModel.generateContent([prompt, imagePart]);
        const text = result.response.text().trim();

        if (text.length > 0) {
          parsedPages.push({
            pageNumber: page.page_number,
            text,
          });
        }
      } catch (err: any) {
        console.warn(`[OcrService] Gemini Vision OCR failed on Page ${page.page_number}:`, err.message);
      }
    }

    return parsedPages;
  }

  /**
   * Complete OCR Pipeline: Renders pages, runs Tesseract OCR, with Gemini Vision fallback
   */
  static async extractTextFromScannedPdf(pdfBuffer: Buffer): Promise<ParsedPage[]> {
    // 1. Render pages to images
    const pageImages = await this.renderPdfPagesToImages(pdfBuffer);
    if (!pageImages || pageImages.length === 0) {
      throw new Error('Could not render any pages from the uploaded PDF for OCR.');
    }

    // 2. Run Tesseract.js OCR
    try {
      const tesseractResults = await this.performTesseractOcr(pageImages);
      const totalChars = tesseractResults.reduce((acc, p) => acc + p.text.length, 0);

      if (totalChars > 30) {
        console.log(`[OcrService] Tesseract OCR successfully extracted ${totalChars} chars across ${tesseractResults.length} page(s).`);
        return tesseractResults;
      }
    } catch (tessError: any) {
      console.warn('[OcrService] Tesseract OCR encountered an issue, trying Gemini Vision fallback:', tessError.message);
    }

    // 3. Fallback to Gemini Multimodal Vision OCR
    console.log('[OcrService] Activating Gemini Multimodal Vision OCR fallback...');
    const visionResults = await this.performGeminiVisionOcr(pageImages);
    return visionResults;
  }
}
