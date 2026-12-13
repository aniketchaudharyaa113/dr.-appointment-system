import { Module } from '@nestjs/common';
import { PaymentController } from './controllers/payment.controller';
import { PaymentService } from './services/payment.service';
import { LedgerService } from './services/ledger.service';
import { RefundPolicyService } from './services/refund-policy.service';
import { FakePaymentProvider } from './providers/fake.provider';
import { RazorpayProvider } from './providers/razorpay.provider';
import { PAYMENT_PROVIDER } from './providers/payment-provider.interface';
import { PlatformModule } from '../platform/platform.module';
import { env } from '../../common/config/env.schema';

@Module({
  imports: [PlatformModule],
  controllers: [PaymentController],
  providers: [
    LedgerService,
    RefundPolicyService,
    PaymentService,
    FakePaymentProvider,
    RazorpayProvider,
    {
      provide: PAYMENT_PROVIDER,
      useFactory: (
        fake: FakePaymentProvider,
        rzp: RazorpayProvider,
      ) => {
        if (env.PAYMENT_PROVIDER === 'RAZORPAY') return rzp;
        if (env.PAYMENT_PROVIDER === 'FAKE') return fake;
        throw new Error(`Unsupported PAYMENT_PROVIDER: ${String(env.PAYMENT_PROVIDER)}`);
      },
      inject: [FakePaymentProvider, RazorpayProvider],
    },
  ],
  exports: [PaymentService, LedgerService, RefundPolicyService, PAYMENT_PROVIDER],
})
export class PaymentsModule {}
