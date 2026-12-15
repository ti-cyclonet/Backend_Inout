import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Medio de pago configurado por el negocio ("Datáfono Bancolombia", "Nequi").
 * `kind` es el tipo base (EFECTIVO, TRANSFERENCIA, TARJETA, NEQUI, DAVIPLATA,
 * OTRO) que usan la factura electrónica y los reportes. No se borran: se
 * desactivan, para no perder el nombre en las ventas que ya lo usaron.
 */
@Entity({ name: 'payment_methods', schema: 'manufacturing' })
@Index(['tenantId', 'sortOrder'])
export class PaymentMethodConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  @Column({ type: 'varchar', length: 20 })
  kind: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  /** Pide el número de aprobación o referencia al cobrar (datáfono, transferencia). */
  @Column({ type: 'boolean', default: false })
  requiresReference: boolean;

  /** % que cobra el banco o la plataforma por cada cobro (comisión estimada en la caja). */
  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  commissionPercent: number;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
