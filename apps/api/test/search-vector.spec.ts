import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import * as http from 'node:http';
import {
  bootTestApp,
  resetDatabaseAndRedis,
  seedVerifiedDoctor,
  seedPatient,
  seedAdmin,
  signJwtForUser,
  TestContext,
} from './helpers/test-app';
import { ElasticsearchClient } from '../src/modules/search/elasticsearch.client';
import { computeSemanticEmbedding, formatPgVectorLiteral } from '@medibook/shared';

describe('Search & Vector Engine: Elasticsearch (Lucene) + pgvector HNSW', () => {
  let ctx: TestContext;
  let esClient: ElasticsearchClient;

  beforeAll(async () => {
    ctx = await bootTestApp();
    esClient = ctx.app.get(ElasticsearchClient);
  });

  afterAll(async () => {
    if (ctx) await ctx.app.close();
  });

  beforeEach(async () => {
    esClient.configure({ baseUrl: undefined });
    await resetDatabaseAndRedis(ctx.prisma, ctx.redisClient);
  });

  it('indexes verified doctors into pgvector HNSW and ranks clinical semantic queries accurately without exposing emails', async () => {
    const admin = await seedAdmin(ctx.prisma);
    const patient = await seedPatient(ctx.prisma);

    const { doctor: cardio } = await seedVerifiedDoctor(ctx.prisma, {
      name: 'Dr. Heart Specialist',
      specialty: 'Cardiology',
      consultationFeePaise: 90000,
    });
    const { doctor: derm } = await seedVerifiedDoctor(ctx.prisma, {
      name: 'Dr. Skin Specialist',
      specialty: 'Dermatology',
      consultationFeePaise: 60000,
    });

    await ctx.prisma.symptomSpecialty.createMany({
      data: [
        { symptom: 'chest pain', specialty: 'Cardiology' },
        { symptom: 'skin rash', specialty: 'Dermatology' },
      ],
    });

    // Non-admin must be blocked from manual reindex
    const forbiddenReindex = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/search/reindex',
      headers: { authorization: `Bearer ${signJwtForUser(patient)}` },
    });
    expect(forbiddenReindex.statusCode).toBe(403);

    // Admin triggers reindex
    const reindexRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/search/reindex',
      headers: { authorization: `Bearer ${signJwtForUser(admin)}` },
    });
    expect(reindexRes.statusCode).toBe(200);
    expect(reindexRes.json().indexedPostgresCount).toBe(2);

    // Search via pgvector + tsvector hybrid
    const searchRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/search/doctors?q=chest%20pain%20cardiac',
    });
    expect(searchRes.statusCode).toBe(200);
    const body = searchRes.json();
    expect(body.engine).toBe('pgvector-hybrid');
    expect(body.data.length).toBeGreaterThanOrEqual(1);
    expect(body.data[0].id).toBe(cardio.id);
    expect(body.data[0].scores.semanticScore).toBeGreaterThan(0.2);
    expect(body.data[0].email).toBeUndefined();
    expect(body.facets.specialties).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ specialty: 'Cardiology', count: 1 }),
        expect.objectContaining({ specialty: 'Dermatology', count: 1 }),
      ]),
    );

    // Specialty filter narrows results properly
    const dermRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/search/doctors?specialty=Dermatology',
    });
    expect(dermRes.statusCode).toBe(200);
    expect(dermRes.json().data.map((d: any) => d.id)).toEqual([derm.id]);
  });

  it('integrates with Elasticsearch _bulk and _search (fuzziness, highlights & facets) when configured', async () => {
    const admin = await seedAdmin(ctx.prisma);
    const { doctor: cardio } = await seedVerifiedDoctor(ctx.prisma, {
      name: 'Dr. Lucene Cardio',
      specialty: 'Cardiology',
    });
    await seedVerifiedDoctor(ctx.prisma, {
      name: 'Dr. General Care',
      specialty: 'General Medicine',
    });

    const bulkActions: any[] = [];
    const esServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'GET' && req.url === '/') {
          res.end(
            JSON.stringify({
              cluster_name: 'curabridge-es-test',
              version: { lucene_version: '9.11.1' },
            }),
          );
          return;
        }
        if (req.method === 'HEAD' && req.url?.includes('_doctors')) {
          res.writeHead(404);
          res.end();
          return;
        }
        if (req.method === 'PUT' && req.url?.includes('_doctors') && !req.url.includes('/_doc/')) {
          res.end(JSON.stringify({ acknowledged: true }));
          return;
        }
        if (req.method === 'POST' && req.url === '/_bulk') {
          bulkActions.push(raw);
          res.end(JSON.stringify({ errors: false, items: [] }));
          return;
        }
        if (req.method === 'POST' && req.url?.endsWith('/_search')) {
          const parsed = JSON.parse(raw || '{}');
          const queryText = parsed?.query?.bool?.must?.[0]?.multi_match?.query || '';
          res.end(
            JSON.stringify({
              hits: {
                total: { value: 1 },
                hits: queryText.toLowerCase().includes('cardiolgy')
                  ? [
                      {
                        _id: cardio.id,
                        _score: 14.5,
                        highlight: {
                          specialty: ['<em>Cardiology</em>'],
                        },
                      },
                    ]
                  : [],
              },
              aggregations: {
                specialties: {
                  buckets: [
                    { key: 'Cardiology', doc_count: 1 },
                    { key: 'General Medicine', doc_count: 1 },
                  ],
                },
              },
            }),
          );
          return;
        }
        res.end(JSON.stringify({ ok: true }));
      });
    });

    await new Promise<void>((resolve) => esServer.listen(0, '127.0.0.1', resolve));
    const addr = esServer.address() as { port: number };
    esClient.configure({ baseUrl: `http://127.0.0.1:${addr.port}` });

    try {
      const statusRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/search/status',
        headers: { authorization: `Bearer ${signJwtForUser(admin)}` },
      });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.json().engine).toBe('elasticsearch+pgvector-hybrid');
      expect(statusRes.json().searchEngine.luceneVersion).toBe('9.11.1');

      const reindexRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/search/reindex',
        headers: { authorization: `Bearer ${signJwtForUser(admin)}` },
      });
      expect(reindexRes.statusCode).toBe(200);
      expect(reindexRes.json().indexedElasticsearchCount).toBe(2);
      expect(bulkActions.length).toBe(1);

      const searchRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/search/doctors?q=cardiolgy',
      });
      expect(searchRes.statusCode).toBe(200);
      const body = searchRes.json();
      expect(body.engine).toBe('elasticsearch+pgvector-hybrid');
      expect(body.data[0].id).toBe(cardio.id);
      expect(body.data[0].highlights).toContain('<em>Cardiology</em>');
    } finally {
      esClient.configure({ baseUrl: undefined });
      await new Promise<void>((resolve) => esServer.close(() => resolve()));
    }
  });

  it('serves autocomplete suggestions, semantic knowledge RAG chunks, and syncs on doctor approval/deactivation', async () => {
    const admin = await seedAdmin(ctx.prisma);

    await ctx.prisma.symptomSpecialty.create({
      data: { symptom: 'chest tightness', specialty: 'Cardiology' },
    });

    // Insert a sample knowledge chunk into ai_knowledge_chunks using matching 384-d embedding
    const title = 'Emergency Triage — Acute Chest Pain';
    const content = 'Patients reporting acute chest tightness or radiating arm pain should dial 112 immediately.';
    const vecLiteral = formatPgVectorLiteral(computeSemanticEmbedding(`${title}\n${content}`));
    await ctx.prisma.$executeRaw`
      INSERT INTO ai_knowledge_chunks (id, source, title, content, embedding)
      VALUES ('test-chunk-1', 'emergency_triage.md', ${title}, ${content}, ${vecLiteral}::vector)
      ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content, embedding = EXCLUDED.embedding;
    `;

    // Register a new unverified doctor and verify via Admin
    const regRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: `new-doc-${Date.now()}@medibook.test`,
        password: 'Password123!',
        name: 'Dr. Newly Verified',
        role: 'DOCTOR',
        specialty: 'Cardiology',
        licenseNumber: 'WMC-99112',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const pendingUserId = regRes.json().user.id;
    const pendingDoc = await ctx.prisma.doctor.findUnique({ where: { userId: pendingUserId } });
    expect(pendingDoc).toBeTruthy();

    // Approve doctor -> automatically triggers search index sync
    const verifyRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/doctors/${pendingDoc!.id}/verify`,
      headers: { authorization: `Bearer ${signJwtForUser(admin)}` },
      payload: { status: 'APPROVED' },
    });
    expect(verifyRes.statusCode).toBe(201);

    const indexedRow = await ctx.prisma.$queryRaw<Array<{ doctor_id: string }>>`
      SELECT doctor_id FROM doctor_search_documents WHERE doctor_id = ${pendingDoc!.id}::uuid;
    `;
    expect(indexedRow).toHaveLength(1);

    // Autocomplete suggestions endpoint
    const suggestRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/search/suggestions?q=chest',
    });
    expect(suggestRes.statusCode).toBe(200);
    expect(suggestRes.json().symptoms.length).toBeGreaterThanOrEqual(1);

    // Knowledge RAG retrieval endpoint
    const knowledgeRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/search/knowledge?q=chest%20tightness%20emergency',
    });
    expect(knowledgeRes.statusCode).toBe(200);
    expect(knowledgeRes.json().engine).toBe('pgvector-tsvector-rrf');
    expect(knowledgeRes.json().results[0].id).toBe('test-chunk-1');

    // Deactivating the doctor removes them from search index immediately
    const deactRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/users/${pendingUserId}/deactivate`,
      headers: { authorization: `Bearer ${signJwtForUser(admin)}` },
    });
    expect(deactRes.statusCode).toBe(200);

    const afterDeact = await ctx.prisma.$queryRaw<Array<{ doctor_id: string }>>`
      SELECT doctor_id FROM doctor_search_documents WHERE doctor_id = ${pendingDoc!.id}::uuid;
    `;
    expect(afterDeact).toHaveLength(0);
  });
});
