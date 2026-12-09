import { IsString, IsOptional, IsInt, IsUUID, Min, Max } from 'class-validator';

export class CreateFinancialAccountDto {
  @IsUUID()
  @IsOptional()
  gymId?: string;

  @IsString()
  name: string;

  @IsString()
  type: string;

  @IsInt()
  @Min(-2147483648)
  @Max(2147483647)
  @IsOptional()
  initialBalance?: number;
}
