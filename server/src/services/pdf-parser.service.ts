import crypto from 'crypto';
import pdfParse from 'pdf-parse';
import { ParsedPage, ParsedPdfDocument } from '../types/index.js';
import { OcrService } from './ocr.service.js';

export class PdfParserService {
  /**
   * Computes SHA-256 hash of a file buffer to guarantee deduplication
   */
  static computeHash(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  /**
   * Cleans raw extracted text from common PDF artifacts
   */
  static cleanText(text: string): string {
    return (
      text
        // Replace non-breaking spaces and zero-width spaces
        .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
        // Normalize line breaks
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        // Remove repeated empty lines (more than 2)
        .replace(/\n{3,}/g, '\n\n')
        // Clean trailing spaces per line
        .replace(/[ \t]+$/gm, '')
        // Clean leading/trailing outer whitespace
        .trim()
    );
  }

  /**
   * Parses PDF buffer into structured page-by-page text
   */
  static async parsePdf(buffer: Buffer, fileName: string): Promise<ParsedPdfDocument> {
    const fileHash = this.computeHash(buffer);
    const pages: ParsedPage[] = [];

    // Custom pagerender to capture page-level text
    const customPagerender = async (pageData: any): Promise<string> => {
      const textContent = await pageData.getTextContent();
      let lastY: number | null = null;
      let text = '';

      for (const item of textContent.items) {
        if (lastY === null || lastY === item.transform[5]) {
          text += item.str + ' ';
        } else {
          text += '\n' + item.str + ' ';
        }
        lastY = item.transform[5];
      }

      const pageNumber = pageData.pageIndex + 1;
      const cleaned = this.cleanText(text);
      if (cleaned.length > 0) {
        pages.push({
          pageNumber,
          text: cleaned,
        });
      }

      return cleaned;
    };

    const parsed = await pdfParse(buffer, {
      pagerender: customPagerender,
    });

    // Fallback if custom pagerender did not populate pages (e.g., 1-page doc)
    if (pages.length === 0 && parsed.text) {
      pages.push({
        pageNumber: 1,
        text: this.cleanText(parsed.text),
      });
    }

    // Check if document is a scanned image PDF lacking digital text
    if (OcrService.isScannedPdf(pages)) {
      console.log(
        `[PdfParserService] Detected image/scanned PDF without digital text layer (${fileName}). Engaging Tesseract OCR Pipeline...`
      );
      try {
        const ocrPages = await OcrService.extractTextFromScannedPdf(buffer);
        if (ocrPages.length > 0) {
          pages.length = 0; // Clear empty placeholder pages
          for (const op of ocrPages) {
            const cleaned = this.cleanText(op.text);
            if (cleaned.length > 0) {
              pages.push({
                pageNumber: op.pageNumber,
                text: cleaned,
              });
            }
          }
        }
      } catch (ocrErr: any) {
        console.error(`[PdfParserService] OCR Pipeline error for ${fileName}:`, ocrErr.message);
      }
    }

    const fullText = pages.map((p) => p.text).join('\n\n');

    return {
      fileHash,
      fileName,
      fileSizeBytes: buffer.length,
      totalPages: pages.length > 0 ? pages[pages.length - 1].pageNumber : parsed.numpages || 1,
      pages,
      fullText,
    };
  }
}
