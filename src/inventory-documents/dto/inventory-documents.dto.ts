import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { MAX_LINES } from '../inventory-documents.rules';

export class InventoryDocumentLineDto {
  @IsIn(['material', 'composite', 'product'])
  itemType: 'material' | 'composite' | 'product';

  @IsUUID()
  itemId: string;

  @IsNumber()
  @Min(0.01)
  quantity: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  unitCost?: number | null;

  @IsOptional()
  @IsUUID()
  lotId?: string | null;
}

export class CreateInventoryDocumentDto {
  @IsIn(['IN', 'OUT'])
  type: 'IN' | 'OUT';

  @IsUUID()
  reasonId: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => InventoryDocumentLineDto)
  lines: InventoryDocumentLineDto[];
}

export class VoidInventoryDocumentDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(255)
  reason: string;
}

export class CreateInventoryReasonDto {
  @IsIn(['IN', 'OUT'])
  type: 'IN' | 'OUT';

  @IsString()
  @MaxLength(60)
  name: string;
}

export class UpdateInventoryReasonDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
