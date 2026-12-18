import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { InvoiceStatus } from '../payables-rules';
import type { AppliedWithholding } from '../../withholdings/withholdings.rules';

/**
 * Factura de compra: el encabezado de una entrada de mercancía de un proveedor.
 * Sus materiales son `purchase_records` con `strInvoiceId` (siguen siendo los
 * lotes y alimentando el Kardex). Lo que se le debe al proveedor:
 * `total - withheldTotal - paid` (las retenciones las paga el negocio a la DIAN).
 */
@Entity({ name: 'purchase_invoices', schema: 'manufacturing' })
@Index(['tenantId', 'status'])
@Index(['tenantId', 'supplierId'])
@Index(['tenantId', 'dueDate'])
export class PurchaseInvoice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  /** Consecutivo interno: FC-00001. */
  @Column({ type: 'varchar', length: 20 })
  code: string;

  @Column({ type: 'uuid' })
  supplierId: string;

  /** Número de la factura del proveedor. */
  @Column({ type: 'varchar', length: 60 })
  supplierInvoiceNumber: string;

  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'int', default: 0 })
  paymentTermDays: number;

  @Column({ type: 'date' })
  dueDate: string;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  subtotal: number;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  discount: number;

  /** IVA de la factura. */
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  tax: number;

  /** Otros cargos o descargos (fletes, cuota de asociado…). */
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  charges: number;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  total: number;

  /** Retenciones practicadas al proveedor (con la tarifa y la base de ese día). */
  @Column({ type: 'jsonb', nullable: true })
  withholdings: AppliedWithholding[] | null;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  withheldTotal: number;

  /** Documento soporte (proveedor no obligado a facturar): DS-00001. */
  @Column({ type: 'varchar', length: 20, nullable: true })
  supportDocCode: string | null;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  paid: number;

  @Column({ type: 'varchar', length: 12, default: 'PENDIENTE' })
  status: InvoiceStatus;

  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  createdByEmail: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  voidedAt: Date | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  voidedByEmail: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  voidReason: string | null;
}
