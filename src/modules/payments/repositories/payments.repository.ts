import { Injectable } from '@nestjs/common';
import { PaymentStatus, Prisma } from '@prisma/client';

@Injectable()
export class PaymentsRepository {
  create(
    tx: Prisma.TransactionClient,
    data: Prisma.PaymentUncheckedCreateInput,
  ) {
    return tx.payment.create({
      data,
    });
  }

  findById(
    id: string,
    tx: Prisma.TransactionClient,
  ) {
    return tx.payment.findUnique({
      where: { id },
      include: {
        booking: {
          include: {
            items: true,
          },
        },
      },
    });
  }

  updateStatus(
    id: string,
    status: PaymentStatus,
    tx: Prisma.TransactionClient,
  ) {
    return tx.payment.updateMany({
      where: {
        id,
        status: PaymentStatus.PENDING,
      },
      data: { status },
    });
  }
}