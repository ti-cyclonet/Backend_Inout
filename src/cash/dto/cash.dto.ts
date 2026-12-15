import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { PAYMENT_METHODS } from '../../credit/entities/receivable-payment.entity';
import { MOVEMENT_TYPES } from '../cash-rules';

export class CreatePaymentMethodDto {
  @IsString()
  @MaxLength(60)
  name: string;

  @IsIn(PAYMENT_METHODS as unknown as string[])
  kind: string;

  @IsOptional()
  @IsBoolean()
  requiresReference?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(30)
  commissionPercent?: number;
}

export class UpdatePaymentMethodDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsIn(PAYMENT_METHODS as unknown as string[])
  kind?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresReference?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(30)
  commissionPercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(999)
  sortOrder?: number;
}

export class OpenCashDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  registerName?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  openingCash: number;
}

export class CashMovementDto {
  @IsIn(MOVEMENT_TYPES as unknown as string[])
  type: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsString()
  @MaxLength(200)
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  person?: string;
}

export class CashCutDto {
  /** Todo el efectivo que hay en el cajón, base incluida. Opcional en la X. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  countedCash?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
