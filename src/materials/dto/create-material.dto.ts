import { IsInt, IsOptional, IsString, IsNumber, IsBoolean, Min, Max, MaxLength } from 'class-validator';

export class CreateMaterialDto {
  @IsString()
  strName: string;

  /** Marca (opcional). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  strBrand?: string | null;

  @IsInt()
  ingQuantity: number;

  @IsNumber()
  fltPrice: number;

  @IsString()
  @IsOptional()
  strDescription?: string;

  @IsInt()
  ingMaxStock: number;

  @IsInt()
  ingMinStock: number;

  @IsString()
  strUnitMeasure: string;

  @IsString()
  strDischargeUnit: string;

  /** Unidades que trae cada paquete o caja (null = no aplica). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000000)
  intPackSize?: number | null;

  @IsString()
  @IsOptional()
  dtmCreationDate?: string;

  @IsString()
  strStatus: string;

  @IsString()
  @IsOptional()
  strUrlImage?: string;

  @IsString()
  @IsOptional()
  strLocation?: string;

  @IsInt()
  @IsOptional()
  categoryId?: number;

  @IsOptional()
  images?: any[]; // Array de imágenes para procesar

  @IsOptional()
  blnBulkUpload?: boolean;

  @IsBoolean()
  @IsOptional()
  blnMarketplaceVisible?: boolean;

  /** Repuesto o insumo que se ofrece a los técnicos de Magenta. */
  @IsBoolean()
  @IsOptional()
  blnMagentaPart?: boolean;

  /** Enlace del video (YouTube, Vimeo, TikTok o Instagram); '' o null lo quita. Lo normaliza el servicio. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  strVideoUrl?: string | null;

  @IsBoolean()
  @IsOptional()
  blnForResale?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  strSalePresentation?: string;

  @IsNumber()
  @IsOptional()
  @Min(0)
  fltPresentationQuantity?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  fltSalePrice?: number;

  /** Margen propio (sobre el costo, 0–1000 %); null o vacío = heredar. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  fltMarginPercent?: number | null;

  @IsInt()
  @IsOptional()
  @Min(0)
  ingPlannedMonthlyUnits?: number;
}
