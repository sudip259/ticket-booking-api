import { ApiProperty } from '@nestjs/swagger';
import { TicketTier } from '@prisma/client';
import { Expose, Transform } from 'class-transformer';

export class TicketResponseDto {

  @Expose()
  id!: string
  
  @Expose()
  @ApiProperty({ enum: TicketTier })
  tier!: TicketTier;

  @Expose()
  @Transform(() => 'USD')
  @ApiProperty()
  currency!: string;

  @Expose()
  @ApiProperty({ example: 10000 })
  priceCents!: number;

  @Expose()
  @ApiProperty({ example: 100000 })
  total!: number;

  @Expose()
  @ApiProperty({ example: 99999 })
  available!: number;
}
