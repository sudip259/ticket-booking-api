import { IsString } from "class-validator";

export class PaymentConfirmationDto {

  @IsString()
  userId!: string;
}
