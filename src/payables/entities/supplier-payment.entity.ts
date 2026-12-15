import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Abono (o pago total) a una factura de compra. Si se pagó con efectivo de la
 * caja, `cashMovementId` es el gasto (RC-) que bajó el efectivo esperado.
 */
@Entity({ name: 'supplier_payments', schema: 'manufacturing' })
@Index(['tenantId', 'invoiceId'])
@Index(['tenantId', 'date'])
export class SupplierPayment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  /** Comprobante de egreso: PP-00001. */
  @Column({ type: 'varchar', length: 20 })
  code: string;

  @Column({ type: 'uuid' })
  invoiceId: string;

  @Column({ type: 'uuid' })
  supplierId: string;

  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: number;

  /** Tipo base del medio (EFECTIVO, TRANSFERENCIA…). */
  @Column({ type: 'varchar', length: 20 })
  method: string;

  @Column({ type: 'uuid', nullable: true })
  paymentMethodId: string | null;

  @Column({ type: 'varchar', length: 60, nullable: true })
  methodName: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  reference: string | null;

  @Column({ type: 'uuid', nullable: true })
  cashMovementId: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  createdByEmail: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
