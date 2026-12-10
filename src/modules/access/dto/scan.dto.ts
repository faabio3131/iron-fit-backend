import { IsInt, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class ScanDto {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  qrToken: string;

  @IsUUID()
  deviceId: string;

  @IsString()
  @MinLength(32)
  @MaxLength(128)
  deviceToken: string;

  @IsString()
  @MinLength(16)
  @MaxLength(128)
  nonce: string;

  @IsInt()
  timestamp: number;
}
