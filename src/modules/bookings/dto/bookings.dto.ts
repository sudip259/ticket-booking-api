import { PaginationQueryDto } from '@common/dto/pagination-query.dto';
import { BookingStatus, PaymentStatus, TicketTier } from '@prisma/client';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateBookingItemDto {
  @IsEnum(TicketTier)
  tier!: TicketTier;

  @IsInt()
  @Min(1)
  quantity!: number;
}

export class CreateBookingDto {
  @IsString()
  @IsNotEmpty()
  userId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((item: CreateBookingItemDto) => item.tier)
  @ValidateNested({ each: true })
  @Type(() => CreateBookingItemDto)
  items!: CreateBookingItemDto[];
}

export class BookingItemResponseDto {
  @Expose()
  id!: string;

  @Expose()
  bookingId!: string;

  @Expose()
  tier!: TicketTier;

  @Expose()
  quantity!: number;

  @Expose()
  unitPriceCents!: number;

  @Expose()
  lineTotalCents!: number;
}

export class BookingPaymentResponseDto {
  @Expose()
  id!: string;

  @Expose()
  reference!: string;

  @Expose()
  status!: PaymentStatus;
}

export class BookingResponseDto {
  @Expose()
  id!: string;

  @Expose()
  userId!: string;

  @Expose()
  status!: BookingStatus;

  @Expose()
  currency!: string;

  @Expose()
  totalCents!: number;

  @Expose()
  expiresAt!: Date | null;

  @Expose()
  createdAt!: Date;

  @Expose()
  @Type(() => BookingItemResponseDto)
  items!: BookingItemResponseDto[];

  @Expose()
  @Type(() => BookingPaymentResponseDto)
  payment!: BookingPaymentResponseDto;
}

export class CreateBookingResponseDto extends BookingResponseDto { }

export class BookingListResponseDto {
  @Expose()
  @Type(() => BookingResponseDto)
  data!: BookingResponseDto[];

  @Expose()
  total!: number;

  @Expose()
  page!: number;

  @Expose()
  limit!: number;
}

export class BookingQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(BookingStatus)
  status?: BookingStatus;
}

export class ActiveBookingsDto {
  @IsString()
  userId!: string
}