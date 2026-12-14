import { PrismaClient, TicketTier } from '@prisma/client';

const tiers = [
  { tier: TicketTier.VIP, priceCents: 10000, total: 100000, available: 100000 },
  { tier: TicketTier.FRONT_ROW, priceCents: 5000, total: 1000000, available: 1000000 },
  { tier: TicketTier.GA, priceCents: 1000, total: 100000000, available: 100000000 },
];

export async function seedTickets(prisma: PrismaClient) {
  for (const tier of tiers)
    await prisma.ticketInventory.upsert({ where: { tier: tier.tier }, update: {}, create: tier });
}
