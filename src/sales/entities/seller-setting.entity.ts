import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Comisión y meta mensual de cada vendedor (usuario de Authoriza) del negocio.
 * La fila con sellerId = 'NEGOCIO' guarda la meta mensual de todo el negocio.
 */
@Entity({ name: 'seller_settings', schema: 'manufacturing' })
@Index(['tenantId', 'sellerId'], { unique: true })
export class SellerSetting {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'varchar', length: 64 })
  sellerId: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  sellerName: string | null;

  /** % de comisión sobre lo vendido sin IVA/INC (0–50). */
  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  commissionPercent: number;

  /** Meta de ventas del mes (con impuestos, como «Vendido»); null = sin meta. */
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  monthlyGoal: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
