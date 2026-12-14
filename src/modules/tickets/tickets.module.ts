import { Module } from '@nestjs/common';

import { TicketsController } from './controllers/tickets.controller';
import { TicketsRepository } from './repositories/tickets.repository';
import { TicketsService } from './services/tickets.service';
@Module({
  controllers: [TicketsController],
  providers: [
    TicketsService,
    TicketsRepository,
  ],
  exports:[TicketsRepository]
})
export class TicketsModule {}
