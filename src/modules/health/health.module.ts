import { Module } from '@nestjs/common';

import { HealthController } from './controllers/health.controller';
import { HEALTH_REPOSITORY } from './interfaces/health.interface';
import { PrismaHealthRepository } from './repositories/prisma-health.repository';
import { HealthService } from './services/health.service';

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    PrismaHealthRepository,
    { provide: HEALTH_REPOSITORY, useExisting: PrismaHealthRepository },
  ],
})
export class HealthModule {}
