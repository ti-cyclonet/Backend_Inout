import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn } from 'typeorm';
import { Category } from '../../categories/entities/category.entity';

@Entity({ name: 'products', schema: 'manufacturing' })
export class Product {
  @PrimaryGeneratedColumn('uuid')
  strId: string;

  @Column({ type: 'varchar', length: 100 })
  strTenantId: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  strCode: string;

  @Column({ type: 'varchar', length: 100 })
  strName: string;

  /** Marca (opcional): no todos los artículos la tienen. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  strBrand: string | null;

  @Column({ type: 'text', nullable: true })
  strDescription: string;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  fltPrice: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  fltCost: number;

  /** Mano de obra DIRECTA por unidad (opcional): costo trazable a este
   * producto específico (ej. horas de un operario dedicadas a fabricarlo),
   * distinto de la nómina indirecta que ya se prorratea vía overhead. */
  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  fltDirectLaborCost: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  ingQuantity: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  ingReservedStock: number;

  @Column({ type: 'varchar', length: 50 })
  strMeasurementUnit: string;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  ingStockMin: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  ingStockMax: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  strLocation: string;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  strStatus: string;

  @Column({ type: 'int', nullable: true })
  intCategoryId: number;

  /** Opcional: si aparece en el catálogo del MarketPlace del tenant. Por
   * defecto true para no cambiar el comportamiento de productos existentes. */
  @Column({ type: 'boolean', nullable: false, default: true })
  blnMarketplaceVisible: boolean;

  /** Repuesto o insumo que el negocio ofrece a los técnicos de Magenta (magenta-parts). */
  @Column({ type: 'boolean', nullable: false, default: false })
  blnMagentaPart: boolean;

  /** Video del producto: enlace de YouTube, Vimeo, TikTok o Instagram (common/product-video.ts). */
  @Column({ type: 'varchar', length: 300, nullable: true })
  strVideoUrl: string | null;

  /** Taller enlazado que fabrica este producto (orders/supplier-links). Null = lo hace la tienda. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  strSupplierLinkId: string | null;

  /** Producto del taller que se le pide cuando este se vende. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  strSupplierProductId: string | null;

  /** Colección por temporada (collections/): fuera de sus fechas no se ve en la tienda en línea. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  strCollectionId: string | null;

  /** Fabricación bajo pedido: se puede pedir sin stock; el faltante queda
   * "por fabricar" en el pedido (ver common/order-stock.ts). */
  @Column({ type: 'boolean', nullable: false, default: false })
  blnMadeToOrder: boolean;

  /** Horas que toma fabricarlo (para estimar cuándo estará listo un pedido). */
  @Column({ type: 'int', nullable: true })
  intProductionLeadHours: number | null;

  /** Minutos que toma fabricarlo (manda sobre intProductionLeadHours, que queda de respaldo). */
  @Column({ type: 'int', nullable: true })
  intProductionLeadMinutes: number | null;

  /** Unidades que salen en una tanda de intProductionLeadMinutes (ej. bandeja de
   *  12 pandebonos). El tiempo de un pedido = tandas × minutos (common/lead-time). */
  @Column({ type: 'int', nullable: false, default: 1 })
  intUnitsPerBatch: number;

  /** Margen de ganancia propio (sobre el costo). null = usar el de su categoría o el del período (ver common/pricing-margin.ts). */
  @Column({ type: 'decimal', precision: 7, scale: 2, nullable: true })
  fltMarginPercent: number | null;

  /** Producto "para armar": listas de la carta de las que el cliente escoge
   * en la tienda (ej. 2 proteínas). Ver products/product-choices.ts. */
  /** Presentaciones de venta (8 oz, 12 oz…): cada una es un producto con su
   * receta, precio y stock; las de una misma familia comparten este id (el
   * del producto con el que se creó la familia). null = sin presentaciones. */
  @Column({ type: 'uuid', nullable: true })
  strVariantGroupId: string | null;

  /** Nombre de la presentación que ve el cliente, ej. "8 oz". */
  @Column({ type: 'varchar', length: 40, nullable: true })
  strVariantLabel: string | null;

  @Column({ type: 'json', nullable: true })
  jsonChoiceGroups: { block: string; min: number; max: number }[] | null;

  @ManyToOne(() => Category)
  @JoinColumn({ name: 'intCategoryId' })
  category: Category;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  dtmCreationDate: Date;
}
