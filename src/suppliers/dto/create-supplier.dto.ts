import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { OmitType, PartialType } from '@nestjs/mapped-types';

export class CreateSupplierDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  contactName: string;

  @IsString()
  @IsOptional()
  address?: string;

  @IsString()
  @IsOptional()
  documentType?: string;

  @IsString()
  @IsOptional()
  documentNumber?: string;

  @IsString()
  @IsOptional()
  contactEmail?: string;

  @IsString()
  @IsOptional()
  contactPhone?: string;

  @IsString()
  @IsOptional()
  status?: string;

  /** Días de plazo para pagarle (0 = de contado). */
  @IsInt()
  @Min(0)
  @Max(365)
  @IsOptional()
  paymentTermDays?: number;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  city?: string;

  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;

  /** No está obligado a facturar: sus compras llevan documento soporte. */
  @IsBoolean()
  @IsOptional()
  requiresSupportDoc?: boolean;

  /** Retenciones que se le practican por defecto (conceptos del maestro). */
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('all', { each: true })
  @IsOptional()
  withholdingConceptIds?: string[];
}

/** Editar: todo opcional. El estado no se cambia aquí (retirar = DELETE, que descuenta del plan). */
export class UpdateSupplierDto extends PartialType(OmitType(CreateSupplierDto, ['status'] as const)) {}
