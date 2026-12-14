import { Inject, Injectable } from '@nestjs/common';

import { HEALTH_REPOSITORY, HealthRepository } from '../interfaces/health.interface';

@Injectable()
export class HealthService {
  constructor(@Inject(HEALTH_REPOSITORY) private readonly healthRepository: HealthRepository) {}

  checkDatabase(): Promise<void> {
    return this.healthRepository.pingDatabase();
  }
}
