import { ParsedPage } from '../types/index.js';

export interface ChunkOptions {
  chunkSize?: number; // Target character length (default: 1000)
  chunkOverlap?: number; // Target overlap character length (default: 200)
  minChunkLength?: number; // Discard tiny noise chunks under this length (default: 60)
}

export interface GeneratedChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  charLength: number;
}

export class RecursiveTextChunker {
  private static readonly BANKING_SECTION_PATTERNS = [
    { title: 'Most Important Terms & Conditions (MITC)', regex: /(?:most\s+important\s+terms|mitc)/i },
    { title: 'Fees and Charges', regex: /(?:fees?\s+(?:and|&)\s+charges?|annual\s+fee|joining\s+fee|fee\s+schedule|tariff)/i },
    { title: 'Interest Rates & Finance Charges', regex: /(?:interest\s+rates?|finance\s+charges?|apr|annualized\s+percentage\s+rate|repayment\s+period)/i },
    { title: 'Rewards, Cashback & Benefits', regex: /(?:rewards?\s+(?:program|points?)|cashback|milestone\s+benefits?|welcome\s+gift|lounge\s+access)/i },
    { title: 'Eligibility & Documentation', regex: /(?:eligibility(?:\s+criteria)?|documents?\s+required|minimum\s+income|age\s+criteria)/i },
    { title: 'Exclusions & Non-accrual', regex: /(?:exclusions?|non-accrual|transactions?\s+not\s+eligible|capping|fuel\s+surcharge)/i },
    { title: 'Loan Terms, EMI & Foreclosure', regex: /(?:emi\s+calculation|foreclosure|pre-?payment|penal\s+interest|tenure|moratorium)/i },
    { title: 'Billing, Payment & Grace Period', regex: /(?:billing\s+cycle|minimum\s+amount\s+due|payment\s+due\s+date|grace\s+period)/i },
    { title: 'Dispute Resolution & Grievance Redressal', regex: /(?:grievance|ombudsman|nodal\s+officer|dispute\s+resolution)/i },
  ];

  /**
   * Detects banking section header from chunk text
   */
  private static detectSectionTitle(text: string, previousTitle: string | null): string | null {
    const firstLines = text.split('\n').slice(0, 3).join(' ');
    for (const pattern of this.BANKING_SECTION_PATTERNS) {
      if (pattern.regex.test(firstLines)) {
        return pattern.title;
      }
    }
    // Also check for bold/caps headers like "1. SCHEDULE OF CHARGES"
    const capsHeaderMatch = firstLines.match(/^([A-Z0-9\s,&/\-]{4,50})(?:\n|:|$)/);
    if (capsHeaderMatch && capsHeaderMatch[1].trim().length > 5) {
      return capsHeaderMatch[1].trim();
    }
    return previousTitle;
  }

  /**
   * Recursively splits a text block by prioritizing natural paragraph and sentence boundaries
   */
  private static splitTextRecursively(
    text: string,
    chunkSize: number,
    chunkOverlap: number,
    separators: string[] = ['\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' ', '']
  ): string[] {
    if (text.length <= chunkSize) {
      return [text.trim()];
    }

    let separator = separators[separators.length - 1];

    for (let i = 0; i < separators.length; i++) {
      const sep = separators[i];
      if (sep === '' || text.includes(sep)) {
        separator = sep;
        break;
      }
    }

    const rawSplits = separator === '' ? text.split('') : text.split(separator);
    const result: string[] = [];
    let currentPiece: string[] = [];
    let currentLength = 0;

    for (const split of rawSplits) {
      const piece = split.trim();
      if (!piece) continue;

      const pieceLength = piece.length + (separator ? separator.length : 0);

      if (currentLength + pieceLength > chunkSize && currentPiece.length > 0) {
        const chunkText = currentPiece.join(separator).trim();
        if (chunkText.length > 0) {
          result.push(chunkText);
        }

        // Apply overlap: keep the trailing pieces that fit within chunkOverlap
        let overlapLength = 0;
        const overlapPiece: string[] = [];
        for (let j = currentPiece.length - 1; j >= 0; j--) {
          const item = currentPiece[j];
          if (overlapLength + item.length <= chunkOverlap) {
            overlapPiece.unshift(item);
            overlapLength += item.length + separator.length;
          } else {
            break;
          }
        }
        currentPiece = overlapPiece;
        currentLength = overlapLength;
      }

      currentPiece.push(piece);
      currentLength += pieceLength;
    }

    if (currentPiece.length > 0) {
      const remainingText = currentPiece.join(separator).trim();
      if (remainingText.length > 0) {
        result.push(remainingText);
      }
    }

    return result;
  }

  /**
   * Chunks pages of a document while preserving page numbers and banking section context
   */
  static chunkDocumentPages(
    pages: ParsedPage[],
    options: ChunkOptions = {}
  ): GeneratedChunk[] {
    const {
      chunkSize = 1000,
      chunkOverlap = 200,
      minChunkLength = 60,
    } = options;

    const chunks: GeneratedChunk[] = [];
    let chunkIndex = 0;
    let currentSectionTitle: string | null = null;

    for (const page of pages) {
      const pageText = page.text.trim();
      if (pageText.length < minChunkLength) {
        continue;
      }

      const rawChunks = this.splitTextRecursively(
        pageText,
        chunkSize,
        chunkOverlap
      );

      for (const rawChunk of rawChunks) {
        if (rawChunk.length < minChunkLength) {
          continue;
        }

        currentSectionTitle = this.detectSectionTitle(rawChunk, currentSectionTitle);

        chunks.push({
          chunkIndex,
          pageNumber: page.pageNumber,
          sectionTitle: currentSectionTitle,
          content: rawChunk,
          charLength: rawChunk.length,
        });

        chunkIndex++;
      }
    }

    return chunks;
  }
}
