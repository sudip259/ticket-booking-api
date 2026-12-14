import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { IdempotencyModule } from '../idempotency/idempotency.module';
import { PaymentsModule } from '../payments/payments.module';
import { TicketsModule } from '../tickets/tickets.module';
import { BOOKING_EXPIRATION_QUEUE } from './constants/bookings.constants';
import { BookingsController } from './controllers/bookings.controller';
import { BookingExpirationProcessor } from './processors/booking-expiration.processor';
import { BookingsRepository } from './repositories/bookings.repository';
import { BookingExpirationService } from './services/booking-expiration.service';
import { BookingsService } from './services/bookings.service';

@Module({
  imports: [
    PaymentsModule, 
    TicketsModule, 
    IdempotencyModule,
     BullModule.registerQueue({
      name: BOOKING_EXPIRATION_QUEUE,
    }),
  ],
  controllers: [BookingsController],
  providers: [
    BookingsService,
    BookingExpirationService,
    BookingsRepository, 
    BookingExpirationProcessor
  ],
})
export class BookingsModule {}
