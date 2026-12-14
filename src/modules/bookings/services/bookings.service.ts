
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../database/services/prisma.service';
import { IdempotencyRepository } from '../../idempotency/repositories/idempotency.repository';
import { CreateBookingDto, CreateBookingItemDto } from '../dto/bookings.dto';
import { TicketsRepository } from '../../tickets/repositories/tickets.repository';
import { BookingStatus, PaymentProvider, PaymentStatus, Prisma } from '@prisma/client';
import { BookingsRepository } from '../repositories/bookings.repository';
import { PaymentsRepository } from '../../payments/repositories/payments.repository';
import { BOOKING_EXPIRATION_JOB, BOOKING_EXPIRATION_MINUTES, BOOKING_EXPIRATION_QUEUE } from '../constants/bookings.constants';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PaginationQueryDto } from '@common/dto/pagination-query.dto';
import { CacheService } from '../../cache/services/cache.service';

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingsRepository: BookingsRepository,
    private readonly ticketInventoryRepository: TicketsRepository,
    private readonly idempotencyRepository: IdempotencyRepository,
    private readonly paymentsRepository: PaymentsRepository,
    private readonly cacheService: CacheService,
    @InjectQueue(BOOKING_EXPIRATION_QUEUE)
    private readonly expirationQueue: Queue,
  ) { }

  async create(idempotencyKey: string, dto: CreateBookingDto) {

    const { hash: requestHash, bookings } = this.#hashRequest(dto)

    return this.prisma.$transaction(async (tx) => {
      const existingBooking = await this.#resolveExistingBooking(
        idempotencyKey,
        requestHash,
        tx,
      );

      if (existingBooking) {
        return existingBooking.booking;
      }

      const idempotency = await this.idempotencyRepository.create(
        tx, { key: idempotencyKey, requestHash },
      );

      if (!idempotency.count) {
        throw new ConflictException('Booking is already being processed');
      }

      const inventory = await this.ticketInventoryRepository.findByTiers(
        bookings.map((item) => item.tier),
        tx,
      );

      if (inventory.length !== bookings.length) {
        throw new NotFoundException('Ticket inventory not found');
      }

      const {
        bookingItems,
        totalCents
      } = await this.#resolveBookingItems(bookings, inventory, tx)

      const expiresAt = new Date(
        Date.now() + BOOKING_EXPIRATION_MINUTES * 60 * 1000,
      );

      const booking = await this.bookingsRepository.create(
        tx,
        {
          userId: dto.userId,
          totalCents,
          status: BookingStatus.PENDING,
          items: bookingItems,
          expiresAt
        },
      );

      await this.expirationQueue.add(
        BOOKING_EXPIRATION_JOB,
        {
          bookingId: booking.id,
        },
        {
          delay: Math.max(0, expiresAt.getTime() - Date.now()),
          jobId: `expire-booking-${booking.id}`,
          removeOnComplete: true,
        },
      );

      const payment = await this.paymentsRepository.create(
        tx,
        {
          bookingId: booking.id,
          amount: totalCents,
          currency: booking.currency,
          status: PaymentStatus.PENDING,
          provider: PaymentProvider.SIMULATOR,
          reference: `pay-${booking.id}-${Date.now()}`,
        }
      );

      await this.idempotencyRepository.complete(
        tx,
        idempotencyKey,
        booking.id,
      );

      return {
        ...booking,
        payment
      };
    });
  }

  async findOne(id: string) {
    const cacheKey = `booking:${id}`;
    const cached = await this.cacheService.get<
      NonNullable<Awaited<ReturnType<BookingsRepository['findById']>>>
    >(cacheKey);

    if (cached) {
      return cached;
    }

    const booking = await this.bookingsRepository.findById(id);

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    await this.cacheService.set(cacheKey, booking);

    return booking;
  }

  async findAll(pagination: PaginationQueryDto, status?: BookingStatus) {
    const cacheKey = `bookings:${pagination.page}:${pagination.limit}:${status ?? 'all'}`;
    const cached = await this.cacheService.get<
      Awaited<ReturnType<BookingsRepository['findAll']>>
    >(cacheKey);

    if (cached) {
      return cached;
    }

    const bookings = await this.bookingsRepository.findAll(
      pagination.page,
      pagination.limit,
      status,
    );

    await this.cacheService.set(cacheKey, bookings);

    return bookings;
  }


  async #resolveExistingBooking(idempotencyKey: string, requestHash: string, tx: Prisma.TransactionClient) {
    const existing = await this.idempotencyRepository.findByKey(
      idempotencyKey,
      tx,
    );

    // if FE request with same idempotency key but for different request we should not allow it
    if (existing && existing.requestHash !== requestHash) {
      throw new BadRequestException(
        'This request key has already been used for a different booking.',
      );
    }

    // if FE request with same idempotency key and same request hash, this is the existing booking, we can return it
    if (existing?.booking && existing.requestHash === requestHash) {
      return existing;
    }


    // if FE request with same idempotency key and no booking and same request hash, this means the booking is being processed, we should not allow it
    if (existing) {
      throw new ConflictException(
        'Your booking is being processed. Please wait a moment.',
      );
    }
  }

  async #resolveBookingItems(bookings: CreateBookingItemDto[], inventory: Prisma.TicketInventoryGetPayload<{}>[], tx: Prisma.TransactionClient): Promise<{ totalCents: number, bookingItems: Prisma.BookingItemUncheckedCreateWithoutBookingInput[] }> {
    let totalCents = 0;
    const bookingItems = [];

    for (const item of bookings) {
      const ticket = inventory.find(
        (entry) => entry.tier === item.tier,
      );

      if (!ticket || ticket.available < item.quantity) {
        throw new ConflictException(
          `Insufficient tickets available for ${item.tier}`,
        );
      }

      const reserved = await this.ticketInventoryRepository.reserveTickets(
        item.tier,
        item.quantity,
        tx,
      );

      if (!reserved.count) {
        throw new ConflictException(
          `Insufficient tickets available for ${item.tier}`,
        );
      }

      const lineTotalCents = ticket.priceCents * item.quantity;

      totalCents += lineTotalCents;

      bookingItems.push({
        tier: item.tier,
        quantity: item.quantity,
        unitPriceCents: ticket.priceCents,
        lineTotalCents,
      });
    }
    return {
      bookingItems,
      totalCents
    }
  }

  #hashRequest(dto: CreateBookingDto): { hash: string, bookings: CreateBookingItemDto[] } {
    const bookings = [...dto.items].sort((a, b) =>
      a.tier.localeCompare(b.tier),
    );

    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          userId: dto.userId,
          items: bookings.map(({ tier, quantity }) => ({ tier, quantity })),
        }),
      )
      .digest('hex');

    return {
      hash,
      bookings
    }
  }

}
