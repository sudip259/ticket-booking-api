import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  BookingStatus,
  PaymentStatus,
} from '@prisma/client';

import { PrismaService } from '../../database/services/prisma.service';
import { BookingsRepository } from '../../bookings/repositories/bookings.repository';
import { PaymentsRepository } from '../repositories/payments.repository';
import { TicketsRepository } from '../../tickets/repositories/tickets.repository';
import { ModuleRef } from '@nestjs/core';

@Injectable()
export class PaymentsService implements OnModuleInit {
  private bookingsRepo!: BookingsRepository;
  private ticketRepo!: TicketsRepository;

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsRepository: PaymentsRepository,
    private readonly moduleRef: ModuleRef
  ) {
   }

   onModuleInit() {
    this.bookingsRepo = this.moduleRef.get(BookingsRepository, {
      strict: false,
    });

    this.ticketRepo = this.moduleRef.get(TicketsRepository, {
      strict: false,
    });
  }

  async confirm(paymentId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const payment = await this.paymentsRepository.findById(
        paymentId,
        tx,
      );

      if (!payment || payment.booking.userId !== userId) {
        throw new NotFoundException('Payment not found');
      }

      if (payment.status === PaymentStatus.CONFIRMED) {
        return payment;
      }

      if (payment.status !== PaymentStatus.PENDING) {
        throw new ConflictException('Payment cannot be confirmed');
      }

      const bookingUpdated = await this.bookingsRepo.updateStatus(
        payment.bookingId,
        BookingStatus.PENDING,
        BookingStatus.CONFIRMED,
        tx,
      );

      if (!bookingUpdated.count) {
        throw new ConflictException('Booking cannot be confirmed');
      }

      const paymentUpdated = await this.paymentsRepository.updateStatus(
        paymentId,
        PaymentStatus.CONFIRMED,
        tx,
      );

      if (!paymentUpdated.count) {
        throw new ConflictException('Payment cannot be confirmed');
      }

      return this.paymentsRepository.findById(paymentId, tx);
    });
  }

  async cancel(paymentId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const payment = await this.paymentsRepository.findById(
        paymentId,
        tx,
      );

      if (!payment || payment.booking.userId !== userId) {
        throw new NotFoundException('Payment not found');
      }

      if (payment.status === PaymentStatus.FAILED) {
        return payment;
      }

      if (payment.status !== PaymentStatus.PENDING) {
        throw new ConflictException('Payment cannot be cancelled');
      }

      const bookingUpdated = await this.bookingsRepo.updateStatus(
        payment.bookingId,
        BookingStatus.PENDING,
        BookingStatus.CANCELLED,
        tx,
      );

      if (!bookingUpdated.count) {
        throw new ConflictException('Booking cannot be cancelled');
      }

      for (const item of payment.booking.items) { 
        await this.ticketRepo.releaseTickets(
          item.tier,
          item.quantity,
          tx,
        );
      }

      return this.paymentsRepository.findById(paymentId, tx);
    });
  }
}