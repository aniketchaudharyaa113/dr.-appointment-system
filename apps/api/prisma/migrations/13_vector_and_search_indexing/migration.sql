CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Vector + Lucene-compatible Full-Text Search index for verified doctor discovery
CREATE TABLE IF NOT EXISTS "doctor_search_documents" (
  "doctor_id" UUID NOT NULL,
  "specialty" VARCHAR(100) NOT NULL,
  "search_text" TEXT NOT NULL,
  "tsv" tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce("specialty", '') || ' ' || coalesce("search_text", ''))
  ) STORED,
  "embedding" vector(384) NOT NULL,
  "indexed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "doctor_search_documents_pkey" PRIMARY KEY ("doctor_id"),
  CONSTRAINT "doctor_search_documents_doctor_id_fkey"
    FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_doctor_search_docs_tsv"
  ON "doctor_search_documents" USING GIN ("tsv");

CREATE INDEX IF NOT EXISTS "idx_doctor_search_docs_trgm"
  ON "doctor_search_documents" USING GIN ("search_text" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "idx_doctor_search_docs_embedding"
  ON "doctor_search_documents" USING hnsw ("embedding" vector_cosine_ops);
