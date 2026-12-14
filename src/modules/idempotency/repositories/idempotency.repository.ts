
import { Injectable } from '@nestjs/common';
import { IdempotencyStatus, Prisma } from '@prisma/client';

import { PrismaService } from '../../database/services/prisma.service';


@Injectable()
export class IdempotencyRepository {
    constructor(private readonly prisma: PrismaService) { }

    async findByKey(key: string, tx: Prisma.TransactionClient) {

        return tx.idempotencyKey.findUnique({
            where: { key },
            include: {
                booking: {
                    include: { items: true },
                },
            },
        });
    }

    async create(
        tx: Prisma.TransactionClient,
        input: {
            key: string;
            requestHash: string;
        },
    ) {
        return tx.idempotencyKey.createMany({
            data: {
                ...input,
                status: IdempotencyStatus.PROCESSING,
            },
            skipDuplicates: true,
        });
    }

    async complete(
        tx: Prisma.TransactionClient,
        key: string,
        bookingId: string,
    ) {
        return tx.idempotencyKey.update({
            where: { key },
            data: {
                status: IdempotencyStatus.COMPLETED,
                bookingId,
            },
        });
    }
}
