import {
    Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';

import { PaymentConfirmationDto } from '../dto/payments.dto';
import { PaymentsService } from '../services/payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Patch(':id/confirm')
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentConfirmationDto
  ) {
    return this.paymentsService.confirm(id, dto.userId);
  }

  @Patch(':id/cancel')
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentConfirmationDto
  ) {
    return this.paymentsService.cancel(id, dto.userId);
  }
}