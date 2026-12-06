import assert from 'assert';
import { ConceptNetService } from '../services/conceptnet.service.js';

const status = ConceptNetService.getStatus();
console.log('ConceptNet status:', status);
assert.strictEqual(status.installed, true, 'ConceptNet SQLite DB must be installed');
assert.ok(status.edgesCount > 100000, `Expected >100k edges, got ${status.edgesCount}`);

const creditCardEdges = ConceptNetService.lookupConcept('credit card', 5);
console.log('Sample "credit card" edges:', creditCardEdges.slice(0, 3));
assert.ok(creditCardEdges.length > 0, 'Expected ConceptNet edges for "credit card"');

const queryKnowledge = ConceptNetService.getKnowledgeForQuery(
  'What is collateral for a home loan?',
  'home loan collateral mortgage'
);
console.log('Query knowledge:\n' + queryKnowledge.formattedContext);
console.log('Expansion terms:', queryKnowledge.expansionTerms);
assert.ok(queryKnowledge.matchedConcepts.length > 0, 'Expected matched concepts for banking query');
assert.ok(queryKnowledge.formattedContext.includes('CONCEPTNET 5'), 'Expected formatted ConceptNet 5 header');

console.log('All ConceptNet 5 checks passed!');
