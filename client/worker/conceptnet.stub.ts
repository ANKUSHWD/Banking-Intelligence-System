export class ConceptNetService {
  static getStatus() {
    return {
      installed: false,
      source: 'unavailable' as const,
      dbPath: '',
      version: null as string | null,
      edgesCount: 0,
    };
  }

  static getKnowledgeForQuery(_rawQuestion: string, _englishQuery = '') {
    return {
      matchedConcepts: [],
      expansionTerms: [],
      formattedContext: '',
    };
  }
}
