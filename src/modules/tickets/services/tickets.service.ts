import { Injectable } from '@nestjs/common';

import { TicketsRepository } from '../repositories/tickets.repository';


@Injectable()
export class TicketsService {

  constructor(
    private readonly ticketInventoryRepository: TicketsRepository,
  ) { }

  findAll() {
    return this.ticketInventoryRepository.findAll();
  }
}
