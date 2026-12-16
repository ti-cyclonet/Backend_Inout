import { IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class LoyaltySettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsNumber() @Min(1) pesosPerPoint?: number;
  @IsOptional() @IsInt() @Min(0) pointsPerPurchase?: number;
  @IsOptional() @IsNumber() @Min(0.01) pointValue?: number;
  @IsOptional() @IsInt() @Min(1) minRedeem?: number;
  @IsOptional() @IsInt() @Min(0) @Max(120) expiryMonths?: number;
}

/** Ajuste manual del saldo (administrador): + suma, − resta. */
export class LoyaltyAdjustDto {
  @IsInt() @Min(-10_000_000) @Max(10_000_000) points: number;
  @IsString() @IsNotEmpty() @MaxLength(250) reason: string;
  /** Nombre del cliente (los clientes vienen de Authoriza). */
  @IsOptional() @IsString() @MaxLength(200) customerName?: string;
}
