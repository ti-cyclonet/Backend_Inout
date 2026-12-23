import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, Unique } from 'typeorm';
import { Category } from '../../categories/entities/category.entity';

@Entity({ name: 'materials-t', schema: 'manufacturing'} )
@Unique(['strName', 'strTenantId'])
@Unique(['strCode'])
export class MaterialT {
  @PrimaryGeneratedColumn('uuid')
  strId: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  strCode: string; // Código autoincremental ABC-T-00001

  @Column({ type: 'varchar', length: 255 })
  strName: string;

  /** Marca (opcional): no todos los artículos la tienen. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  strBrand: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: false, default: 0 })
  ingQuantity: number;

  /** Cuánto rinde la receta (compositionOne), en strUnitMeasure. null = compuesto
   * anterior a las recetas: sus cantidades eran lo consumido, no una receta. */
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  fltRecipeYield: number | null;

  /** Mano de obra de una tanda de la receta (la que rinde fltRecipeYield). */
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: false, default: 0 })
  fltRecipeLaborCost: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: false, default: 0 })
  fltPrice: number;

  @Column({ type: 'varchar', length: 500, nullable: true })
  strDescription: string;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: false, default: 0 })
  ingMaxStock: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: false, default: 0 })
  ingMinStock: number;

  @Column({ type: 'varchar', length: 50, nullable: false })
  strUnitMeasure: string;

  @Column({ type: 'varchar', length: 50, nullable: false, default: '' })
  strDischargeUnit: string;

  /** Unidades que trae cada paquete o caja (ej. 5, 28, 100), si se mide o descarga en paquetes/cajas. */
  @Column({ type: 'int', nullable: true })
  intPackSize: number | null;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  dtmCreationDate: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
  dtmUpdateDate: Date;

  @Column({ type: 'varchar', length: 20, nullable: false, default: 'Active' })
  strStatus: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  strLocation: string;

  @Column({ type: 'varchar', length: 50, nullable: false })
  strTenantId: string;

  @Column({ type: 'int', nullable: true })
  categoryId: number;

  /** Opcional: si aparece en el catálogo del MarketPlace del tenant. Por
   * defecto true para no cambiar el comportamiento de materiales existentes. */
  @Column({ type: 'boolean', nullable: false, default: true })
  blnMarketplaceVisible: boolean;

  /** Repuesto o insumo que el negocio ofrece a los técnicos de Magenta (magenta-parts). */
  @Column({ type: 'boolean', nullable: false, default: false })
  blnMagentaPart: boolean;

  /** Video del producto: enlace de YouTube, Vimeo, TikTok o Instagram (common/product-video.ts). */
  @Column({ type: 'varchar', length: 300, nullable: true })
  strVideoUrl: string | null;

  // ── Reventa (redistribución, ej. tiendas de barrio) ──────────────────────
  // El stock (ingQuantity) y el costo (fltPrice) están en strUnitMeasure; la
  // reventa se hace por PRESENTACIÓN (ej. "Bolsa 1 kg" = 1000 g).

  /** Material habilitado para venderse tal cual (Ventas, Pedidos, MarketPlace). */
  @Column({ type: 'boolean', nullable: false, default: false })
  blnForResale: boolean;

  /** Nombre de la presentación de venta, ej. "Bolsa 1 kg". */
  @Column({ type: 'varchar', length: 100, nullable: true })
  strSalePresentation: string;

  /** Cantidad en strUnitMeasure que contiene una presentación (ej. 1000). */
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: false, default: 0 })
  fltPresentationQuantity: number;

  /** Precio de venta por presentación (no puede ser menor al sugerido). */
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: false, default: 0 })
  fltSalePrice: number;

  /** Margen de ganancia propio (sobre el costo). null = usar el de su categoría o el del período, para el precio de reventa (ver common/pricing-margin.ts). */
  @Column({ type: 'decimal', precision: 7, scale: 2, nullable: true })
  fltMarginPercent: number | null;

  /** Presentaciones que se planea vender al mes: prorratea el costo indirecto. */
  @Column({ type: 'int', nullable: false, default: 0 })
  ingPlannedMonthlyUnits: number;

  /** Se prepara bajo pedido: se puede pedir aunque no haya stock (lo que
   *  falte queda por fabricar), como los productos con blnMadeToOrder. */
  @Column({ type: 'boolean', nullable: false, default: false })
  blnMadeToOrder: boolean;

  /** Minutos que toma prepararlo (estima cuándo está listo el pedido). */
  @Column({ type: 'int', nullable: true })
  intProductionLeadMinutes: number | null;

  /** Stock reservado por pedidos confirmados, en strUnitMeasure. */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: false, default: 0 })
  ingReservedStock: number;

  @ManyToOne(() => Category, category => category.materialsT)
  @JoinColumn({ name: 'categoryId' })
  category: Category;
}