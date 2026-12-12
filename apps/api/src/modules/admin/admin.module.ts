import { Module, forwardRef } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { SearchModule } from '../search/search.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminRepository } from './repositories/admin.repository';
import { AdminPresenter } from './presenters/admin.presenter';

@Module({
  imports: [PaymentsModule, forwardRef(() => SearchModule)],
  controllers: [AdminController],
  providers: [AdminRepository, AdminPresenter, AdminService],
  exports: [AdminService, AdminRepository, AdminPresenter],
})
export class AdminModule {}
