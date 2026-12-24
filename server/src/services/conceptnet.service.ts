import fs from 'fs';
import path from 'path';

export interface ConceptNetEdge {
  startTerm: string;
  startLang: string;
  rel: string;
  endTerm: string;
  endLang: string;
  weight: number;
  surfaceText?: string | null;
}

export interface ConceptNetKnowledgeResult {
  matchedConcepts: Array<{
    term: string;
    edges: ConceptNetEdge[];
  }>;
  expansionTerms: string[];
  formattedContext: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was',
  'one', 'our', 'out', 'has', 'his', 'how', 'man', 'new', 'now', 'old', 'see', 'two',
  'way', 'who', 'did', 'its', 'let', 'put', 'say', 'she', 'too', 'use', 'what', 'when',
  'where', 'which', 'with', 'this', 'that', 'from', 'they', 'will', 'have', 'been',
  'more', 'about', 'there', 'their', 'would', 'could', 'should', 'please', 'tell',
  'explain', 'define', 'mean', 'means', 'meaning', 'between', 'difference', 'does',
  'kya', 'hai', 'hain', 'mein', 'aur', 'par', 'kaise', 'kitna', 'kitne', 'samjhao',
  'karo', 'milega', 'milenge', 'batao', 'iska', 'uska', 'bank', 'banks',
]);

// Prioritize definitional & functional relations over generic RelatedTo noise
const RELATION_PRIORITY: Record<string, number> = {
  DefinedAs: 10,
  IsA: 9,
  UsedFor: 8,
  Synonym: 8,
  HasPrerequisite: 7,
  Causes: 7,
  CapableOf: 6,
  PartOf: 6,
  HasA: 6,
  HasProperty: 5,
  Antonym: 5,
  SimilarTo: 5,
  AtLocation: 4,
  MotivatedByGoal: 4,
  DerivedFrom: 3,
  RelatedTo: 2,
};

const EXPANSION_RELATIONS = new Set([
  'Synonym',
  'IsA',
  'UsedFor',
  'DefinedAs',
  'SimilarTo',
  'HasPrerequisite',
  'Causes',
  'RelatedTo',
]);

function loadNodeSqlite(): any {
  try {
    return require('node:sqlite');
  } catch {
    return null;
  }
}

export class ConceptNetService {
  private static db: any = null;
  private static initAttempted = false;
  private static cachedStatus: {
    installed: boolean;
    source: 'local-sqlite' | 'unavailable';
    dbPath: string;
    version: string | null;
    edgesCount: number;
  } | null = null;

  private static resolveDbPath(): string {
    const candidates = [
      path.resolve(process.cwd(), 'data/conceptnet/conceptnet.db'),
      path.resolve(process.cwd(), 'server/data/conceptnet/conceptnet.db'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return candidates[0];
  }

  private static getDb(): any {
    if (this.initAttempted) return this.db;
    this.initAttempted = true;

    const dbPath = this.resolveDbPath();
    if (!fs.existsSync(dbPath)) {
      this.cachedStatus = {
        installed: false,
        source: 'unavailable',
        dbPath,
        version: null,
        edgesCount: 0,
      };
      return null;
    }

    const sqlite = loadNodeSqlite();
    if (!sqlite?.DatabaseSync) {
      console.warn('[ConceptNetService] node:sqlite is not available in this Node runtime.');
      this.cachedStatus = {
        installed: false,
        source: 'unavailable',
        dbPath,
        version: null,
        edgesCount: 0,
      };
      return null;
    }

    try {
      this.db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
      const metaRows = this.db.prepare('SELECT key, value FROM meta').all() as Array<{ key: string; value: string }>;
      const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
      this.cachedStatus = {
        installed: true,
        source: 'local-sqlite',
        dbPath,
        version: meta.version || 'conceptnet-5.7.0',
        edgesCount: Number(meta.edges_count || 0),
      };
      return this.db;
    } catch (err: any) {
      console.warn('[ConceptNetService] Failed to open ConceptNet SQLite DB:', err.message);
      this.db = null;
      this.cachedStatus = {
        installed: false,
        source: 'unavailable',
        dbPath,
        version: null,
        edgesCount: 0,
      };
      return null;
    }
  }

  static close(): void {
    if (this.db) {
      try {
        this.db.close?.();
      } catch {
        // ignore close errors during shutdown
      }
      this.db = null;
      this.initAttempted = false;
    }
  }

  static getStatus() {
    if (!this.initAttempted) {
      this.getDb();
    }
    return (
      this.cachedStatus || {
        installed: false,
        source: 'unavailable' as const,
        dbPath: this.resolveDbPath(),
        version: null,
        edgesCount: 0,
      }
    );
  }

  /**
   * Look up ConceptNet 5 edges for a single term (prefers outgoing assertions, falls back to singular form).
   */
  static lookupConcept(rawTerm: string, limit = 10): ConceptNetEdge[] {
    const db = this.getDb();
    if (!db) return [];

    const normalized = rawTerm.replace(/_/g, ' ').trim().toLowerCase();
    if (!normalized) return [];

    const candidates = [normalized];
    if (normalized.endsWith('ies') && normalized.length > 4) {
      candidates.push(`${normalized.slice(0, -3)}y`);
    } else if (normalized.endsWith('s') && normalized.length > 3 && !normalized.endsWith('ss')) {
      candidates.push(normalized.slice(0, -1));
    }

    const queryStmt = db.prepare(`
      SELECT start_term, start_lang, rel, end_term, end_lang, weight, surface_text
      FROM edges
      WHERE start_term = ?
      ORDER BY weight DESC
      LIMIT ?
    `);

    const reverseStmt = db.prepare(`
      SELECT start_term, start_lang, rel, end_term, end_lang, weight, surface_text
      FROM edges
      WHERE end_term = ? AND rel IN ('IsA', 'UsedFor', 'Synonym', 'DefinedAs', 'PartOf', 'RelatedTo')
      ORDER BY weight DESC
      LIMIT ?
    `);

    for (const term of candidates) {
      const outgoing = queryStmt.all(term, limit * 3) as Array<any>;
      const incoming = outgoing.length < limit ? (reverseStmt.all(term, limit) as Array<any>) : [];
      const combined = [...outgoing, ...incoming];
      if (combined.length === 0) continue;

      const seen = new Set<string>();
      const edges: ConceptNetEdge[] = [];
      for (const row of combined) {
        const key = `${row.start_term}|${row.rel}|${row.end_term}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({
          startTerm: row.start_term,
          startLang: row.start_lang,
          rel: row.rel,
          endTerm: row.end_term,
          endLang: row.end_lang,
          weight: Number(row.weight || 1),
          surfaceText: row.surface_text || null,
        });
      }

      return edges
        .sort((a, b) => {
          const scoreA = (RELATION_PRIORITY[a.rel] || 1) * Math.min(a.weight, 5);
          const scoreB = (RELATION_PRIORITY[b.rel] || 1) * Math.min(b.weight, 5);
          return scoreB - scoreA;
        })
        .slice(0, limit);
    }

    return [];
  }

  /**
   * Extract ordered candidate bigrams & unigrams from user query + English search query.
   */
  static extractCandidateTerms(rawQuestion: string, englishQuery = ''): string[] {
    const combined = `${englishQuery} ${rawQuestion}`.trim();
    const tokens = combined
      .toLowerCase()
      .split(/[^a-z0-9\u0900-\u097f]+/i)
      .filter((t) => t.length >= 2);

    const candidates: string[] = [];
    const seen = new Set<string>();

    const addCandidate = (term: string) => {
      if (!term || seen.has(term)) return;
      seen.add(term);
      candidates.push(term);
    };

    // Bigrams first (e.g. "credit card", "home loan", "interest rate", "compound interest")
    for (let i = 0; i < tokens.length - 1; i++) {
      const a = tokens[i];
      const b = tokens[i + 1];
      if (STOP_WORDS.has(a) || STOP_WORDS.has(b)) continue;
      if (a.length < 3 && b.length < 3) continue;
      addCandidate(`${a} ${b}`);
    }

    // Meaningful unigrams
    for (const tok of tokens) {
      if (STOP_WORDS.has(tok)) continue;
      if (tok.length < 3 && !['fd', 'rd', 'kyc', 'upi', 'emi', 'rbi', 'apr'].includes(tok)) continue;
      if (/^\d+$/.test(tok)) continue;
      addCandidate(tok);
    }

    return candidates.slice(0, 12);
  }

  /**
   * Retrieve ConceptNet 5 commonsense & conceptual knowledge for a user query,
   * plus related expansion terms for hybrid/keyword retrieval.
   */
  static getKnowledgeForQuery(rawQuestion: string, englishQuery = ''): ConceptNetKnowledgeResult {
    const db = this.getDb();
    if (!db) {
      return { matchedConcepts: [], expansionTerms: [], formattedContext: '' };
    }

    const candidates = this.extractCandidateTerms(rawQuestion, englishQuery);
    const matchedConcepts: Array<{ term: string; edges: ConceptNetEdge[] }> = [];
    const coveredTokens = new Set<string>();
    const expansionSet = new Set<string>();

    for (const term of candidates) {
      if (matchedConcepts.length >= 4) break;

      // Skip single word if it's already covered by an earlier matched bigram (e.g. skip "card" after "credit card")
      if (!term.includes(' ') && coveredTokens.has(term)) continue;

      const edges = this.lookupConcept(term, 8);
      if (edges.length === 0) continue;

      matchedConcepts.push({ term, edges });
      for (const part of term.split(' ')) {
        coveredTokens.add(part);
      }

      for (const edge of edges) {
        if (!EXPANSION_RELATIONS.has(edge.rel) || edge.weight < 1.0) continue;
        const related = edge.startTerm === term ? edge.endTerm : edge.startTerm;
        if (related && related !== term && related.length >= 3 && related.length <= 32) {
          expansionSet.add(related);
        }
      }
    }

    if (matchedConcepts.length === 0) {
      return { matchedConcepts: [], expansionTerms: [], formattedContext: '' };
    }

    const lines = matchedConcepts.map(({ term, edges }) => {
      const summary = edges
        .slice(0, 6)
        .map((e) => {
          const target = e.startTerm === term ? e.endTerm : `${e.startTerm} -> ${term}`;
          return `${e.rel}: ${target}`;
        })
        .join(' | ');
      return `- [${term}] ${summary}`;
    });

    const formattedContext = `CONCEPTNET 5 COMMONSENSE KNOWLEDGE GRAPH (ConceptNet 5.7):\n${lines.join('\n')}`;
    return {
      matchedConcepts,
      expansionTerms: Array.from(expansionSet).slice(0, 6),
      formattedContext,
    };
  }
}
