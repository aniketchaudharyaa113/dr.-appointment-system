import { describe, it, expect } from 'vitest';
import {
  SEMANTIC_VECTOR_DIM,
  computeSemanticEmbedding,
  cosineSimilarity,
  formatPgVectorLiteral,
} from '../src/search/semantic-embedder';

describe('Shared Semantic Vector Embedder (pgvector 384-d)', () => {
  it('produces L2-normalized 384-d embeddings', () => {
    const vec = computeSemanticEmbedding('Cardiology consultation for chest pain');
    expect(vec).toHaveLength(SEMANTIC_VECTOR_DIM);
    const mag = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
    expect(mag).toBeCloseTo(1, 3);
    expect(formatPgVectorLiteral(vec)).toMatch(/^\[-?\d/);
  });

  it('ranks domain-aligned specialists higher via clinical concept clustering', () => {
    const queryVec = computeSemanticEmbedding('chest pain and high blood pressure');
    const cardioDoc = computeSemanticEmbedding('Cardiology MBBS MD DM Kolkata Heart Institute');
    const dermDoc = computeSemanticEmbedding('Dermatology skin care clinic acne rash');

    expect(cosineSimilarity(queryVec, cardioDoc)).toBeGreaterThan(
      cosineSimilarity(queryVec, dermDoc),
    );
  });
});
