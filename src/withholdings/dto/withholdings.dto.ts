import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { WITHHOLDING_SIDES, WITHHOLDING_TYPES, WithholdingSide, WithholdingType } from '../withholdings.rules';

export class CreateWithholdingConceptDto {
  @IsIn(WITHHOLDING_TYPES as unknown as string[])
  type: WithholdingType;

  @IsString() @Length(3, 80)
  name: string;

  @IsOptional() @IsString() @MaxLength(20)
  dianCode?: string;

  /** Tarifa propia (no va si usa la del período). */
  @IsOptional() @IsNumber() @Min(0.0001) @Max(100)
  rate?: number;

  @IsOptional() @IsBoolean()
  usePeriodRate?: boolean;

  /** Base mínima en UVT. */
  @IsOptional() @IsNumber() @Min(0) @Max(100000)
  minBaseUvt?: number;

  @IsIn(WITHHOLDING_SIDES as unknown as string[])
  appliesTo: WithholdingSide;
}

export class UpdateWithholdingConceptDto {
  @IsOptional() @IsString() @Length(3, 80)
  name?: string;

  @IsOptional() @IsString() @MaxLength(20)
  dianCode?: string;

  @IsOptional() @IsNumber() @Min(0.0001) @Max(100)
  rate?: number;

  @IsOptional() @IsBoolean()
  usePeriodRate?: boolean;

  @IsOptional() @IsNumber() @Min(0) @Max(100000)
  minBaseUvt?: number;

  @IsOptional() @IsIn(WITHHOLDING_SIDES as unknown as string[])
  appliesTo?: WithholdingSide;

  @IsOptional() @IsBoolean()
  active?: boolean;
}
