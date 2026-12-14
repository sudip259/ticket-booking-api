import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../database/services/prisma.service';
import type { HealthRepository } from '../interfaces/health.interface';

@Injectable()
export class PrismaHealthRepository implements HealthRepository {
  constructor(private readonly prisma: PrismaService) {}

  async pingDatabase(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}
