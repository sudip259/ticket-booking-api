import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { ActiveBookingsDto, BookingListResponseDto, BookingQueryDto, BookingResponseDto, CreateBookingDto } from '../dto/bookings.dto';
import { BookingsService } from '../services/bookings.service';

@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookingsService: BookingsService,
  ) { }

  @Post()
  async create(
    @Headers('idempotency-key') idempotencyKey: string,
    @Body() dto: CreateBookingDto,
  ): Promise<BookingResponseDto> {
    const booking = await this.bookingsService.create(
      idempotencyKey,
      dto,
    );

    return plainToInstance(BookingResponseDto, booking, {
      excludeExtraneousValues: true,
    });
  }

  @Get()
  async findAll(@Query() query: BookingQueryDto) {
    const result = await this.bookingsService.findAll(
      query,
    );

    return plainToInstance(BookingListResponseDto, result, {
      excludeExtraneousValues: true,
    });
  }

  @Get(':id')
  async findById(
    @Param('id') id: string,
  ): Promise<BookingResponseDto> {
    const booking = await this.bookingsService.findOne(id);

    return plainToInstance(BookingResponseDto, booking, {
      excludeExtraneousValues: true,
    });
  }

}