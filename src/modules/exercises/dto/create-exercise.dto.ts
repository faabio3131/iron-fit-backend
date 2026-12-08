import { IsString, IsOptional, IsObject, IsNotEmpty, MaxLength, IsUrl } from 'class-validator';

export class CreateExerciseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsString()
  @MaxLength(80)
  @IsOptional()
  muscleGroup?: string;

  @IsString()
  @MaxLength(80)
  @IsOptional()
  movement?: string;

  @IsString()
  @MaxLength(80)
  @IsOptional()
  level?: string;

  @IsString()
  @MaxLength(2048)
  @IsUrl({ protocols: ['https'], require_protocol: true, require_valid_protocol: true })
  @IsOptional()
  videoUrl?: string;

  @IsObject()
  @IsOptional()
  contraindications?: any;
}
