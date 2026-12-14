import { Module } from '@nestjs/common';

import { IdempotencyRepository } from './repositories/idempotency.repository';

@Module({
  providers: [
    IdempotencyRepository,
  ],
  exports:[
    IdempotencyRepository
  ]
})
export class IdempotencyModule {}  
