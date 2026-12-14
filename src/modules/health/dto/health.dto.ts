import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class HealthResponseDto {
  @Expose()
  @ApiProperty({ example: 'ok' })
  status!: string;

  @Expose()
  @ApiProperty({ example: 'ok' })
  database!: string;
}
