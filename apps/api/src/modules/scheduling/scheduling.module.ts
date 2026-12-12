import { Module, forwardRef } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { SearchModule } from '../search/search.module';
import { DoctorService } from './services/doctor.service';
import { SlotService } from './services/slot.service';
import { BookingService } from './services/booking.service';
import { LeaveService } from './services/leave.service';
import { WaitlistService } from './services/waitlist.service';
import { DoctorRepository } from './repositories/doctor.repository';
import { DoctorPresenter } from './presenters/doctor.presenter';
import { DoctorController } from './controllers/doctor.controller';
import { AppointmentController } from './controllers/appointment.controller';
import { WaitlistController } from './controllers/waitlist.controller';

@Module({
  imports: [PaymentsModule, forwardRef(() => SearchModule)],
  controllers: [
    DoctorController,
    AppointmentController,
    WaitlistController,
  ],
  providers: [
    DoctorRepository,
    DoctorPresenter,
    DoctorService,
    SlotService,
    BookingService,
    LeaveService,
    WaitlistService,
  ],
  exports: [
    DoctorRepository,
    DoctorPresenter,
    DoctorService,
    SlotService,
    BookingService,
    LeaveService,
    WaitlistService,
  ],
})
export class SchedulingModule {}
