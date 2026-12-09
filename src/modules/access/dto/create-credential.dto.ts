import { AccessType } from '@prisma/client';
import { IsUUID, IsEnum, IsOptional, IsDateString } from 'class-validator';

export class CreateCredentialDto {
  @IsUUID()
  studentId: string;

  @IsEnum(AccessType)
  @IsOptional()
  type?: AccessType;

  @IsDateString()
  @IsOptional()
  expiresAt?: string;
}
