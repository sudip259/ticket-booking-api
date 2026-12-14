import { Injectable, Logger } from '@nestjs/common';
import { BookingStatus } from '@prisma/client';

import { TicketsRepository } from '../../tickets/repositories/tickets.repository';
import { PrismaService } from '../../database/services/prisma.service';
import { BookingsRepository } from '../repositories/bookings.repository';

@Injectable()
export class BookingExpirationService {
    private readonly logger = new Logger(BookingExpirationService.name);
    constructor(
        private readonly prisma: PrismaService,
        private readonly bookingsRepository: BookingsRepository,
        private readonly ticketsRepository: TicketsRepository,
    ) { }

    async expireBooking(bookingId: string) {
        return this.prisma.$transaction(async (tx) => {
            const booking = await this.bookingsRepository.findById(
                bookingId,
                tx,
            );

            if (!booking || booking.status !== BookingStatus.PENDING) {
                this.logger.log("booking does not expired!!!!")
                return;
            }

            const updated = await this.bookingsRepository.updateStatus(
                bookingId,
                BookingStatus.PENDING,
                BookingStatus.EXPIRED,
                tx,
            );

            if (!updated.count) {
                return;
            }

            for (const item of booking.items) {
                await this.ticketsRepository.releaseTickets(
                    item.tier,
                    item.quantity,
                    tx,
                );
            }
        });
    }
}