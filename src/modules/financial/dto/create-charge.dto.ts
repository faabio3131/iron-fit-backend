import { IsString, IsOptional, IsUUID, IsInt, IsDateString, Min, Max } from 'class-validator';

export class CreateChargeDto {
  @IsUUID()
  studentId: string;

  @IsUUID()
  @IsOptional()
  subscriptionId?: string;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  amount: number;

  @IsDateString()
  dueDate: string;

  @IsString()
  @IsOptional()
  paymentMethod?: string;
}
