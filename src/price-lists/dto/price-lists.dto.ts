import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { MAX_LIST_ITEMS, MAX_PERCENT, PRICE_ITEM_TYPES } from '../price-lists.rules';

export class CreatePriceListDto {
  @IsString() @Length(3, 60)
  name: string;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_PERCENT)
  discountPercent?: number;
}

export class UpdatePriceListDto {
  @IsOptional() @IsString() @Length(3, 60)
  name?: string;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_PERCENT)
  discountPercent?: number;

  @IsOptional() @IsBoolean()
  active?: boolean;
}

export class PriceListItemDto {
  @IsIn(PRICE_ITEM_TYPES as unknown as string[])
  itemType: string;

  @IsUUID()
  itemId: string;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(1_000_000)
  minQuantity?: number;

  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000_000)
  price: number;
}

export class SetPriceListItemsDto {
  @IsArray() @ArrayMaxSize(MAX_LIST_ITEMS)
  @ValidateNested({ each: true }) @Type(() => PriceListItemDto)
  items: PriceListItemDto[];
}

export class SetCustomerPricingDto {
  @IsOptional() @IsString() @Length(0, 200)
  customerName?: string;

  @ValidateIf((o) => o.priceListId !== null) @IsOptional() @IsUUID()
  priceListId?: string | null;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_PERCENT)
  discountPercent?: number;
}
