import { Module, forwardRef } from '@nestjs/common';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { ElasticsearchClient } from './elasticsearch.client';
import { SearchRepository } from './repositories/search.repository';
import { SearchPresenter } from './presenters/search.presenter';
import { SearchIndexService } from './services/search-index.service';
import { SearchService } from './services/search.service';
import { SearchController } from './search.controller';

@Module({
  imports: [forwardRef(() => SchedulingModule)],
  controllers: [SearchController],
  providers: [
    ElasticsearchClient,
    SearchRepository,
    SearchPresenter,
    SearchIndexService,
    SearchService,
  ],
  exports: [
    ElasticsearchClient,
    SearchRepository,
    SearchPresenter,
    SearchIndexService,
    SearchService,
  ],
})
export class SearchModule {}
