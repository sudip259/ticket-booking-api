
import { Injectable } from '@nestjs/common';
import { BookingStatus, Prisma, TicketTier } from '@prisma/client';

import { PrismaService } from '../../database/services/prisma.service';

@Injectable()
export class BookingsRepository {
  constructor(private readonly prisma: PrismaService) { }

  async findById(id: string, tx?: Prisma.TransactionClient) {
    const db = tx || this.prisma;

    return db.booking.findUnique({
      where: { id },
      include: { items: true, payment: true },
    });
  }

  async findPendingByUserId(
    userId: string,
    tx: Prisma.TransactionClient,
  ) {
    return tx.booking.findFirst({
      where: {
        userId,
        status: BookingStatus.PENDING,
      },
      select: {
        id: true,
      },
    });
  }

  async create(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      totalCents: number;
      status: BookingStatus;
      expiresAt: Date;
      items: {
        tier: TicketTier;
        quantity: number;
        unitPriceCents: number;
        lineTotalCents: number;
      }[];
    },
  ) {
    return tx.booking.create({
      data: {
        userId: input.userId,
        totalCents: input.totalCents,
        status: input.status,
        expiresAt: input.expiresAt,
        items: {
          create: input.items,
        },
      },
      include: {
        items: true,
      },
    });
  }
  
  updateStatus(
    id: string,
    currentStatus: BookingStatus,
    status: BookingStatus,
    tx: Prisma.TransactionClient,
  ) {
    return tx.booking.updateMany({
      where: {
        id,
        status: currentStatus,
      },
      data: {
        status,
      },
    });
  }

  async findAll(page: number, limit: number, status?: BookingStatus) {
    const where: Prisma.BookingWhereInput = {
      ...(status && { status }),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        include: {
          items: true,
          payment: {
            select: {
              id: true,
              reference: true,
              status: true,
            },
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
      }),
      this.prisma.booking.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
    };
  }
}
