import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'marketplace_config', schema: 'manufacturing' })
export class MarketplaceConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  tenantId: string;

  @Column({ type: 'varchar', length: 255, unique: true, nullable: true })
  slug: string;

  @Column({ type: 'json' })
  selectedProductIds: string[];

  @Column({ type: 'varchar', length: 20, nullable: true })
  whatsapp: string;

  @Column({ type: 'varchar', length: 7, nullable: true })
  brandColor: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  welcomeMessage: string;

  @Column({ type: 'json', nullable: true })
  schedule: { day: string; open: string; close: string; active: boolean }[];

  @Column({ type: 'varchar', length: 10, default: 'grid' })
  displayMode: string;

  /**
   * Paleta de colores del tema elegido (p. ej. "rojo" en Póster). Null = la
   * paleta original del tema. Va aparte de displayMode porque esa columna es
   * de 10 caracteres y cambiarle el largo hace que synchronize la recree.
   */
  @Column({ type: 'varchar', length: 20, nullable: true })
  palette: string | null;

  /** Formas de pago que ofrece la tienda (ver orders/payment-plans.ts). Null = valores por defecto. */
  @Column({ type: 'json', nullable: true })
  paymentOptions: Record<string, any> | null;

  /** Pedidos programados: horario de entregas, franjas y cupos (ver orders/scheduling.ts). */
  @Column({ type: 'json', nullable: true })
  scheduling: Record<string, any> | null;

  /** Bonos de regalo: activo, valores mínimo/máximo/sugeridos y vigencia (orders/gift-cards). */
  @Column({ type: 'json', nullable: true })
  giftCards: Record<string, any> | null;

  /** Entrega: a domicilio (con su valor) y/o recoger en el local (ver orders/delivery-options.ts). */
  @Column({ type: 'json', nullable: true })
  deliveryOptions: Record<string, any> | null;

  /** Textos de la modal de agradecimiento al entregar (ver orders/thanks-messages.ts). Null = por defecto. */
  @Column({ type: 'json', nullable: true })
  thanksMessages: Record<string, any> | null;

  /** Información de la carta: bloques (proteínas, salsas…), subtítulo, zonas de domicilio, solo domicilios. */
  @Column({ type: 'json', nullable: true })
  menuExtras: Record<string, any> | null;

  /** Opiniones de clientes: activas y si se publican sin revisión (ver product-reviews-rules.ts). Null = apagadas. */
  @Column({ type: 'json', nullable: true })
  reviews: Record<string, any> | null;

  /** Condiciones de compra por prenda: talla, medidas, tela, color e indicaciones (ver orders/order-custom.ts). Null = apagadas. */
  @Column({ type: 'json', nullable: true })
  orderCustom: Record<string, any> | null;

  /** «Vender a técnicos de Magenta»: activo y ciudad (ver magenta-parts/magenta-sales.ts). Null = no vende. */
  @Column({ type: 'json', nullable: true })
  magentaSales: { enabled: boolean; city: string } | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}