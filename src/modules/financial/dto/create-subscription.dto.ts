import { IsString, IsOptional, IsUUID, IsInt, IsDateString, Min, Max } from 'class-validator';

export class CreateSubscriptionDto {
  @IsUUID()
  studentId: string;

  @IsString()
  planName: string;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  amount: number;

  @IsDateString()
  @IsOptional()
  nextBillingAt?: string;
}
