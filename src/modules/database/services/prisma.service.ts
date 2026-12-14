
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const createAdapter = (connectionString: string) =>
  new PrismaPg({
    connectionString,
    // maximum database connection, after max it will reuse
    max: 10,
    // maximum time to wait for new connection
    connectionTimeoutMillis: 2_000,
    // if connection is unused for 30 seconds, it will close the unused connection
    idleTimeoutMillis: 30_000,
  });

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({
      adapter: createAdapter(process.env.DATABASE_URL!),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
