import { IsString, IsNumber, IsOptional, IsDateString, IsIn, IsNotEmpty, MaxLength, IsArray, ArrayMaxSize, ValidateNested, IsUUID, Min, Max, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import { PAYMENT_METHODS } from '../../credit/entities/receivable-payment.entity';

/** Una parte de un pago de contado dividido. */
export class SalePaymentPartDto {
  @IsIn(PAYMENT_METHODS as unknown as string[])
  method: string;

  @IsNumber()
  amount: number;

  /** Medio configurado por el negocio (si se eligió uno). */
  @IsOptional()
  @IsUUID()
  methodId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;
}

export class CreateSaleDto {
  @IsString()
  strTenantId: string;

  @IsString()
  strProductId: string;

  @IsDateString()
  dtmDate: string;

  @IsNumber()
  fltQuantity: number;

  @IsNumber()
  fltUnitPrice: number;

  @IsOptional()
  @IsString()
  customerName?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  items?: any;

  @IsOptional()
  @IsNumber()
  subtotal?: number;

  @IsOptional()
  @IsNumber()
  tax?: number;

  @IsOptional()
  @IsNumber()
  total?: number;

  @IsOptional()
  @IsNumber()
  discount?: number;

  /** Forma de pago: CONTADO (default) o CREDITO (requiere customerId con crédito aprobado). */
  @IsOptional()
  @IsIn(['CONTADO', 'CREDITO'])
  paymentType?: 'CONTADO' | 'CREDITO';

  /** Medio de pago de contado. */
  @IsOptional()
  @IsIn(PAYMENT_METHODS as unknown as string[])
  paymentMethod?: string;

  /** Medio configurado del pago de un solo medio (su tipo manda sobre paymentMethod). */
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  /** N° de aprobación o referencia del pago de un solo medio. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  paymentReference?: string;

  /** Pago de contado dividido en varios medios (ej. efectivo + transferencia). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => SalePaymentPartDto)
  payments?: SalePaymentPartDto[];

  /** Vendedor (usuario del negocio). Si no viene, es quien registra la venta. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sellerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  sellerName?: string;

  /** Puntos del cliente que se redimen como parte del pago (solo contado). */
  @IsOptional()
  @IsInt()
  @Min(1)
  redeemPoints?: number;

  /** Retenciones que practica el cliente (solo contado; se recibe el total menos ellas). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('all', { each: true })
  withholdingConceptIds?: string[];
}

/** Comisión y meta de un vendedor (o del negocio, sellerId = NEGOCIO). Administrador. */
export class SellerSettingDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  sellerName?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50)
  commissionPercent?: number;

  /** null o ausente = sin meta. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyGoal?: number | null;
}

/** Corregir el vendedor de una venta (administrador). */
export class UpdateSaleSellerDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  sellerId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  sellerName: string;
}

export class SendReceiptEmailDto {
  @IsString()
  @MaxLength(254)
  email: string;

  /** Tiquete en PDF (base64), hasta 2 MB. */
  @IsString()
  @MaxLength(2_800_000)
  pdfBase64: string;
}

export class VoidSaleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}
