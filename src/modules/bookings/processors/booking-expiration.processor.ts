import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';

import { BOOKING_EXPIRATION_QUEUE } from '../constants/bookings.constants';
import { BookingExpirationService } from '../services/booking-expiration.service';

@Processor(BOOKING_EXPIRATION_QUEUE)
export class BookingExpirationProcessor extends WorkerHost {
  constructor(
    private readonly bookingExpirationService: BookingExpirationService,
  ) {
    super();
  }

  async process(job: Job<{ bookingId: string }>) {

    await this.bookingExpirationService.expireBooking(
      job.data.bookingId,
    );
  }
}