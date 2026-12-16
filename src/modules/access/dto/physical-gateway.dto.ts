import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class GatewayDeviceAuthDto {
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

export class GatewayClaimDto extends GatewayDeviceAuthDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  authorizationId?: string;
}

export class GatewayIdentifyDto extends GatewayDeviceAuthDto {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  qrToken: string;

  @IsIn(['ENTRY', 'EXIT'])
  direction: 'ENTRY' | 'EXIT';
}

export class GatewayAckDto extends GatewayDeviceAuthDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  authorizationId: string;

  @IsIn(['ACCEPTED', 'REJECTED', 'UNKNOWN'])
  status: 'ACCEPTED' | 'REJECTED' | 'UNKNOWN';
}

export class GatewayPassageDto extends GatewayDeviceAuthDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  authorizationId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  vendorEventId: string;

  @IsString()
  @MaxLength(64)
  occurredAt: string;

  @IsIn(['CONFIRMED', 'NOT_CONFIRMED'])
  outcome: 'CONFIRMED' | 'NOT_CONFIRMED';

  @IsString()
  @MinLength(64)
  @MaxLength(64)
  signature: string;
}
