import { Injectable, Logger } from '@nestjs/common';
import { env } from '../../common/config/env.schema';

export interface IndexedDoctorDocument {
  id: string;
  name: string;
  specialty: string;
  qualifications?: string | null;
  clinicName?: string | null;
  clinicAddress?: string | null;
  experienceYears: number;
  consultationFeePaise: number;
  averageRating: number;
  reviewCount: number;
  isVerified: boolean;
  isActive: boolean;
  symptomsText: string;
}

export interface EsDoctorSearchParams {
  query?: string;
  specialty?: string;
  maxFeePaise?: number;
  minRating?: number;
  limit?: number;
  page?: number;
}

export interface EsSearchHit {
  doctorId: string;
  score: number;
  highlights: string[];
}

export interface EsSearchResult {
  hits: EsSearchHit[];
  total: number;
  specialtyFacets: Array<{ specialty: string; count: number }>;
}

/**
 * Lightweight REST client for Elasticsearch / Apache Lucene 8.x.
 * Gracefully degrades (returns null) when ELASTICSEARCH_URL is unset or unreachable.
 */
@Injectable()
export class ElasticsearchClient {
  private readonly logger = new Logger(ElasticsearchClient.name);
  private readonly timeoutMs = 1500;
  private overrideBaseUrl: string | undefined;

  configure(options: { baseUrl?: string }) {
    this.overrideBaseUrl = options.baseUrl?.trim() || undefined;
  }

  getBaseUrl(): string | undefined {
    const url = this.overrideBaseUrl ?? env.ELASTICSEARCH_URL;
    return url ? url.replace(/\/+$/, '') : undefined;
  }

  getDoctorIndexName(): string {
    return `${env.ELASTICSEARCH_INDEX_PREFIX}_doctors`;
  }

  isConfigured(): boolean {
    return Boolean(this.getBaseUrl());
  }

  private async request<T = any>(
    method: string,
    path: string,
    body?: unknown,
    contentType = 'application/json',
  ): Promise<{ ok: boolean; status: number; data: T | null }> {
    const baseUrl = this.getBaseUrl();
    if (!baseUrl) return { ok: false, status: 0, data: null };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const payload =
        body === undefined
          ? undefined
          : typeof body === 'string'
            ? body
            : JSON.stringify(body);

      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: payload ? { 'Content-Type': contentType } : undefined,
        body: payload,
        signal: controller.signal,
      });

      const text = await res.text();
      let parsed: T | null = null;
      if (text) {
        try {
          parsed = JSON.parse(text) as T;
        } catch {
          parsed = null;
        }
      }
      return { ok: res.ok, status: res.status, data: parsed };
    } catch (err) {
      this.logger.debug(`Elasticsearch request failed (${method} ${path}): ${(err as Error).message}`);
      return { ok: false, status: 0, data: null };
    } finally {
      clearTimeout(timer);
    }
  }

  async ping(): Promise<{ connected: boolean; clusterName?: string; luceneVersion?: string }> {
    if (!this.isConfigured()) return { connected: false };
    const res = await this.request<any>('GET', '/');
    if (!res.ok || !res.data) return { connected: false };
    return {
      connected: true,
      clusterName: res.data.cluster_name,
      luceneVersion: res.data.version?.lucene_version,
    };
  }

  async ensureDoctorIndex(): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const index = this.getDoctorIndexName();
    const head = await this.request('HEAD', `/${index}`);
    if (head.ok) return true;

    const createRes = await this.request('PUT', `/${index}`, {
      settings: {
        number_of_shards: 1,
        number_of_replicas: 0,
      },
      mappings: {
        properties: {
          name: { type: 'text', analyzer: 'standard' },
          specialty: {
            type: 'text',
            fields: { keyword: { type: 'keyword' } },
          },
          qualifications: { type: 'text' },
          clinicName: { type: 'text' },
          clinicAddress: { type: 'text' },
          symptomsText: { type: 'text', analyzer: 'english' },
          experienceYears: { type: 'integer' },
          consultationFeePaise: { type: 'integer' },
          averageRating: { type: 'float' },
          reviewCount: { type: 'integer' },
          isVerified: { type: 'boolean' },
          isActive: { type: 'boolean' },
        },
      },
    });
    return createRes.ok || createRes.status === 400;
  }

  async bulkIndexDoctors(docs: IndexedDoctorDocument[]): Promise<number> {
    if (!this.isConfigured() || docs.length === 0) return 0;
    const ready = await this.ensureDoctorIndex();
    if (!ready) return 0;

    const index = this.getDoctorIndexName();
    const lines: string[] = [];
    for (const doc of docs) {
      lines.push(JSON.stringify({ index: { _index: index, _id: doc.id } }));
      lines.push(JSON.stringify(doc));
    }
    const ndjson = `${lines.join('\n')}\n`;

    const res = await this.request<any>('POST', '/_bulk', ndjson, 'application/x-ndjson');
    if (!res.ok) return 0;
    return docs.length;
  }

  async upsertDoctor(doc: IndexedDoctorDocument): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const ready = await this.ensureDoctorIndex();
    if (!ready) return false;
    const res = await this.request('PUT', `/${this.getDoctorIndexName()}/_doc/${doc.id}`, doc);
    return res.ok;
  }

  async deleteDoctor(doctorId: string): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const res = await this.request('DELETE', `/${this.getDoctorIndexName()}/_doc/${doctorId}`);
    return res.ok || res.status === 404;
  }

  async searchDoctors(params: EsDoctorSearchParams): Promise<EsSearchResult | null> {
    if (!this.isConfigured()) return null;

    const index = this.getDoctorIndexName();
    const limit = params.limit ?? 20;
    const page = params.page ?? 1;
    const from = (page - 1) * limit;

    const filters: any[] = [
      { term: { isVerified: true } },
      { term: { isActive: true } },
    ];
    if (params.specialty) {
      filters.push({ term: { 'specialty.keyword': params.specialty } });
    }
    if (params.maxFeePaise !== undefined) {
      filters.push({ range: { consultationFeePaise: { lte: params.maxFeePaise } } });
    }
    if (params.minRating !== undefined) {
      filters.push({ range: { averageRating: { gte: params.minRating } } });
    }

    const must: any[] = [];
    if (params.query?.trim()) {
      must.push({
        multi_match: {
          query: params.query.trim(),
          fields: [
            'specialty^3',
            'symptomsText^2.5',
            'name^2',
            'qualifications^1.5',
            'clinicName^1.2',
            'clinicAddress',
          ],
          fuzziness: 'AUTO',
          prefix_length: 1,
        },
      });
    }

    const esQuery = {
      from,
      size: limit,
      query: {
        bool: {
          filter: filters,
          ...(must.length > 0 ? { must } : {}),
        },
      },
      highlight: {
        fields: {
          specialty: {},
          symptomsText: {},
          name: {},
          qualifications: {},
          clinicName: {},
        },
      },
      aggs: {
        specialties: {
          terms: { field: 'specialty.keyword', size: 20 },
        },
      },
    };

    const res = await this.request<any>('POST', `/${index}/_search`, esQuery);
    if (!res.ok || !res.data?.hits) return null;

    const hits: EsSearchHit[] = (res.data.hits.hits || []).map((h: any) => {
      const hlObj = h.highlight || {};
      const highlights = Object.values(hlObj).flat().map(String);
      return {
        doctorId: String(h._id),
        score: Number(h._score ?? 0),
        highlights,
      };
    });

    const total =
      typeof res.data.hits.total === 'number'
        ? res.data.hits.total
        : Number(res.data.hits.total?.value ?? hits.length);

    const buckets = res.data.aggregations?.specialties?.buckets || [];
    const specialtyFacets = buckets.map((b: any) => ({
      specialty: String(b.key),
      count: Number(b.doc_count ?? 0),
    }));

    return { hits, total, specialtyFacets };
  }
}
