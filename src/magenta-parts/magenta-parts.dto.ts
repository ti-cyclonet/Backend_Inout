import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';

export const PART_ITEM_TYPES = ['product', 'material', 'material_t'] as const;
export type PartItemType = (typeof PART_ITEM_TYPES)[number];

export class SearchPartsQuery {
  @IsOptional() @IsString() @MaxLength(80)
  q?: string;

  @IsOptional() @IsString() @MaxLength(80)
  city?: string;

  /** Solo de este almacén (para agregar otro artículo al mismo pedido). */
  @IsOptional() @IsString() @MaxLength(100)
  storeId?: string;
}

export class PartLineDto {
  @IsIn(PART_ITEM_TYPES as unknown as string[])
  itemType: PartItemType;

  @IsUUID()
  itemId: string;

  @IsInt() @Min(1) @Max(99)
  quantity: number;
}

export class PartQuoteDto {
  @IsString() @MaxLength(100)
  storeId: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PartLineDto)
  items: PartLineDto[];

  @IsOptional() @IsIn(['DELIVERY', 'PICKUP'])
  fulfillment?: 'DELIVERY' | 'PICKUP';

  @IsOptional() @IsString() @MaxLength(60)
  deliveryZone?: string;
}

export class PartOrderDto extends PartQuoteDto {
  /** Id del pedido en Magenta: repetirlo devuelve el mismo pedido. */
  @IsUUID()
  ref: string;

  @IsIn(['CONTADO', 'CONTRA_ENTREGA', 'MITAD_MITAD'])
  paymentPlan: string;

  /** Total que vio el técnico: si cambió, no se crea el pedido. */
  @IsNumber() @Min(0)
  expectedTotal: number;

  @IsString() @MinLength(2) @MaxLength(120)
  customerName: string;

  @IsString() @MinLength(7) @MaxLength(30)
  customerPhone: string;

  @IsOptional() @IsString() @MaxLength(240)
  customerAddress?: string;

  @IsOptional() @IsNumber() @Min(-90) @Max(90)
  latitude?: number;

  @IsOptional() @IsNumber() @Min(-180) @Max(180)
  longitude?: number;

  @IsOptional() @IsString() @MaxLength(300)
  notes?: string;

  /** Cuándo aceptó los términos y el tratamiento de datos de la tienda, y desde dónde. */
  @IsISO8601()
  acceptedAt: string;

  @IsString() @MaxLength(20)
  termsVersion: string;

  @IsString() @MaxLength(20)
  habeasDataVersion: string;

  @IsOptional() @IsString() @MaxLength(64)
  ipAddress?: string;

  @IsOptional() @IsString() @MaxLength(500)
  userAgent?: string;
}

export class PartStatusDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID(undefined, { each: true })
  refs: string[];
}
