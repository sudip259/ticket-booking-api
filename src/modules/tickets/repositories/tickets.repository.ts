import { Injectable } from '@nestjs/common';
import { Prisma, TicketTier } from '@prisma/client';

import { PrismaService } from '../../database/services/prisma.service';

@Injectable()
export class TicketsRepository {
  constructor(private readonly prisma: PrismaService) { }

  findAll() {
    return this.prisma.ticketInventory.findMany({ orderBy: { priceCents: 'desc' } });
  }

  async reserveTickets(tier: TicketTier, quantity: number, tx: Prisma.TransactionClient) {
    return tx.ticketInventory.updateMany({
      where: {
        tier,
        available: { gte: quantity },
      },
      data: {
        available: { decrement: quantity },
      },
    });
  }

  async findByTiers(tiers: TicketTier[], tx: Prisma.TransactionClient) {
    return tx.ticketInventory.findMany({
      where: {
        tier: {
          in: tiers,
        },
      },
    });
  }

  releaseTickets(tier: TicketTier, quantity: number, tx: Prisma.TransactionClient) {
    return tx.ticketInventory.updateMany({
      where: {
        tier,
      },
      data: {
        available: {
          increment: quantity,
        },
      },
    });
  }
}
