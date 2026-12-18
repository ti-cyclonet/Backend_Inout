import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class PurchaseInvoiceItemDto {
  @IsUUID()
  materialId: string;

  @IsNumber()
  @Min(0.0001)
  quantity: number;

  @IsNumber()
  @Min(0)
  unitPrice: number;

  @IsDateString()
  @IsOptional()
  expirationDate?: string;

  /** N° de lote del proveedor (opcional). */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  lotCode?: string;
}

export class CreatePurchaseInvoiceDto {
  @IsUUID()
  supplierId: string;

  /** Obligatorio, salvo si el proveedor no factura (va el documento soporte). */
  @IsString()
  @IsOptional()
  @MaxLength(60)
  supplierInvoiceNumber?: string;

  @IsDateString()
  date: string;

  /** Sin plazo: el del proveedor. */
  @IsInt()
  @Min(0)
  @Max(365)
  @IsOptional()
  paymentTermDays?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  discount?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  tax?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  charges?: number;

  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;

  /** Retenciones a practicar (sin enviar: las del proveedor; [] = ninguna). */
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('all', { each: true })
  @IsOptional()
  withholdingConceptIds?: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => PurchaseInvoiceItemDto)
  items: PurchaseInvoiceItemDto[];
}

export class SupplierPaymentDto {
  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsDateString()
  @IsOptional()
  date?: string;

  @IsUUID()
  @IsOptional()
  paymentMethodId?: string;

  /** Sin medio configurado: EFECTIVO, TRANSFERENCIA… */
  @IsString()
  @MaxLength(20)
  @IsOptional()
  method?: string;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  reference?: string;

  /** En efectivo: sale del cajón de la caja abierta (queda como gasto RC-). */
  @IsBoolean()
  @IsOptional()
  fromCash?: boolean;

  @IsString()
  @MaxLength(300)
  @IsOptional()
  notes?: string;
}

export class VoidPurchaseInvoiceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}
