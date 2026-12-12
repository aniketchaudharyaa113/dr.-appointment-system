export const SEMANTIC_VECTOR_DIM = 384;

const CLINICAL_CONCEPT_CLUSTERS: Array<{ triggers: string[]; concepts: string[] }> = [
  {
    triggers: ['heart', 'chest', 'cardiac', 'cardiology', 'cardiologist', 'bp', 'pressure', 'hypertension', 'palpitation', 'angina', 'ecg'],
    concepts: ['concept_cardiology', 'concept_cardiovascular', 'concept_heart'],
  },
  {
    triggers: ['skin', 'rash', 'acne', 'eczema', 'itch', 'itching', 'dermatology', 'dermatologist', 'psoriasis', 'hair', 'fungal'],
    concepts: ['concept_dermatology', 'concept_skin', 'concept_cutaneous'],
  },
  {
    triggers: ['child', 'baby', 'infant', 'kid', 'pediatric', 'pediatrics', 'pediatrician', 'vaccination', 'newborn', 'toddler'],
    concepts: ['concept_pediatrics', 'concept_child_care'],
  },
  {
    triggers: ['bone', 'joint', 'knee', 'fracture', 'spine', 'back', 'orthopedic', 'orthopedics', 'sprain', 'arthritis'],
    concepts: ['concept_orthopedics', 'concept_musculoskeletal'],
  },
  {
    triggers: ['brain', 'headache', 'migraine', 'nerve', 'seizure', 'stroke', 'dizzy', 'neurology', 'neurologist', 'vertigo'],
    concepts: ['concept_neurology', 'concept_neurological'],
  },
  {
    triggers: ['fever', 'cough', 'cold', 'flu', 'infection', 'throat', 'stomach', 'fatigue', 'general', 'physician', 'internal', 'medicine', 'virus'],
    concepts: ['concept_general_medicine', 'concept_primary_care'],
  },
  {
    triggers: ['tooth', 'teeth', 'dental', 'dentist', 'dentistry', 'gum', 'cavity', 'jaw'],
    concepts: ['concept_dentistry', 'concept_oral_care'],
  },
  {
    triggers: ['eye', 'vision', 'blurry', 'ophthalmology', 'ophthalmologist', 'cataract', 'retina'],
    concepts: ['concept_ophthalmology', 'concept_eye_care'],
  },
  {
    triggers: ['emergency', 'ambulance', 'critical', 'sos', '112', 'trauma', 'stroke', 'bleeding', 'unconscious'],
    concepts: ['concept_emergency_triage', 'concept_urgent_dispatch'],
  },
  {
    triggers: ['refund', 'cancel', 'cancellation', 'payment', 'checkout', 'razorpay', 'wallet'],
    concepts: ['concept_billing_policy', 'concept_refund_rules'],
  },
  {
    triggers: ['video', 'livekit', 'prescription', 'vitals', 'lab', 'consent', 'telehealth', 'passport'],
    concepts: ['concept_telehealth_workflow', 'concept_clinical_records'],
  },
];

function fnv1a32(input: string, seedOffset = 0): number {
  let hash = (0x811c9dc5 ^ seedOffset) >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Normalizes free-text clinical queries into word tokens and domain concept tokens.
 */
export function expandClinicalQueryTokens(text: string): {
  words: string[];
  concepts: string[];
  trigrams: string[];
} {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim();

  if (!cleaned) {
    return { words: [], concepts: [], trigrams: [] };
  }

  const words = cleaned.split(/\s+/).filter((w) => w.length >= 2);
  const conceptSet = new Set<string>();

  for (const word of words) {
    for (const cluster of CLINICAL_CONCEPT_CLUSTERS) {
      if (
        cluster.triggers.some(
          (trigger) =>
            word === trigger ||
            (word.length >= 4 && (trigger.startsWith(word) || word.startsWith(trigger))),
        )
      ) {
        for (const concept of cluster.concepts) {
          conceptSet.add(concept);
        }
      }
    }
  }

  const trigramSet = new Set<string>();
  for (const word of words) {
    const padded = `_${word}_`;
    for (let i = 0; i <= padded.length - 3; i++) {
      trigramSet.add(padded.slice(i, i + 3));
    }
  }

  return {
    words,
    concepts: Array.from(conceptSet),
    trigrams: Array.from(trigramSet),
  };
}

/**
 * Computes a deterministic, L2-normalized 384-dimensional semantic feature vector
 * compatible with PostgreSQL `pgvector` HNSW cosine similarity (`vector(384)`).
 */
export function computeSemanticEmbedding(text: string): number[] {
  const vec = new Array<number>(SEMANTIC_VECTOR_DIM).fill(0);
  const { words, concepts, trigrams } = expandClinicalQueryTokens(text);

  const addFeature = (token: string, weight: number) => {
    const idx = fnv1a32(token, 17) % SEMANTIC_VECTOR_DIM;
    const sign = (fnv1a32(token, 97) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < words.length; i++) {
    addFeature(`w:${words[i]}`, 2.0);
    if (i + 1 < words.length) {
      addFeature(`b:${words[i]}_${words[i + 1]}`, 1.5);
    }
  }

  for (const concept of concepts) {
    addFeature(`c:${concept}`, 3.2);
  }

  for (const tri of trigrams) {
    addFeature(`t:${tri}`, 0.45);
  }

  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }

  if (normSq === 0) {
    vec[0] = 1;
    return vec;
  }

  const norm = Math.sqrt(normSq);
  for (let i = 0; i < vec.length; i++) {
    vec[i] = Number((vec[i] / norm).toFixed(6));
  }
  return vec;
}

export function formatPgVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}
