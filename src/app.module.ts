import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { configuration } from './config/configuration';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CacheModule } from './modules/cache/cache.module';
import { DatabaseModule } from './modules/database/database.module';
import { HealthModule } from './modules/health/health.module';
import { TicketsModule } from './modules/tickets/tickets.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: assertEnv,
    }),
    DatabaseModule,
    CacheModule,
    TicketsModule,
    BookingsModule,
    HealthModule,
    BullModule.forRoot({
      connection: {
        host: 'redis',
        port: 6379,
      },
    }),
  ],
})
export class AppModule {}

function assertEnv(config: Record<string, unknown>) {
  if (typeof config.DATABASE_URL !== 'string') {
    throw new Error('DATABASE_URL must be a string');
  }

  return config;
}
