import { Controller, Get, Query, Inject } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  UnifiedDoctorSearchQuerySchema,
  UnifiedDoctorSearchQuery,
  SearchSuggestionsQuerySchema,
  SearchSuggestionsQuery,
  KnowledgeSearchQuerySchema,
  KnowledgeSearchQuery,
} from '@medibook/shared';
import { SearchService } from './services/search.service';

@ApiTags('Search & Vector Discovery')
@Controller('search')
export class SearchController {
  constructor(
    @Inject(SearchService) private readonly searchService: SearchService,
  ) {}

  @Get('doctors')
  @ApiOperation({
    summary:
      'Hybrid Elasticsearch (Lucene) + pgvector HNSW semantic doctor discovery with specialty facets',
  })
  async searchDoctors(
    @Query(new ZodValidationPipe(UnifiedDoctorSearchQuerySchema))
    query: UnifiedDoctorSearchQuery,
  ) {
    return this.searchService.searchDoctors(query);
  }

  @Get('suggestions')
  @ApiOperation({
    summary: 'Fast autocomplete across clinical symptoms, medical specialties, and verified doctors',
  })
  async getSuggestions(
    @Query(new ZodValidationPipe(SearchSuggestionsQuerySchema))
    query: SearchSuggestionsQuery,
  ) {
    return this.searchService.getSuggestions(query.q, query.limit);
  }

  @Get('knowledge')
  @ApiOperation({
    summary: 'Hybrid pgvector + tsvector semantic retrieval over verified clinical & policy protocols',
  })
  async searchKnowledge(
    @Query(new ZodValidationPipe(KnowledgeSearchQuerySchema))
    query: KnowledgeSearchQuery,
  ) {
    return this.searchService.searchKnowledge(query.q, query.limit);
  }

  @Get('health')
  @ApiOperation({
    summary: 'Inspect active search & vector indexing engines status',
  })
  async getSearchHealth() {
    return this.searchService.getStatus();
  }
}
