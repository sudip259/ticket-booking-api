import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';

import { TicketResponseDto } from '../dto/tickets.dto';
import { TicketsService } from '../services/tickets.service';

@ApiTags('Tickets')
@Controller('tickets')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  @ApiOperation({ summary: 'List ticket tiers with price and availability' })
  @ApiOkResponse({ type: [TicketResponseDto] })
  async list() {
    return plainToInstance(TicketResponseDto, await this.tickets.findAll(), {
      excludeExtraneousValues: true,
    });
  }
}
