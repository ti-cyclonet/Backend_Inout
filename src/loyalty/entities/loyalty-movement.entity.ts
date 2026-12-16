import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export const LOYALTY_MOVEMENT_TYPES = ['EARN', 'REDEEM', 'REVERSE_EARN', 'REFUND_REDEEM', 'ADJUST', 'EXPIRE'] as const;
export type LoyaltyMovementType = (typeof LOYALTY_MOVEMENT_TYPES)[number];

/** Movimiento de puntos: ganados, redimidos, reversados, ajustados o vencidos. */
@Entity({ name: 'loyalty_movements', schema: 'manufacturing' })
@Index(['tenantId', 'customerId', 'createdAt'])
@Index(['tenantId', 'saleId'])
export class LoyaltyMovement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'varchar', length: 64 })
  customerId: string;

  @Column({ type: 'varchar', length: 20 })
  type: LoyaltyMovementType;

  /** Con signo: + suma al saldo, − resta. */
  @Column({ type: 'int' })
  points: number;

  /** Valor en pesos (al redimir o reintegrar). */
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  value: number;

  @Column({ type: 'int' })
  balanceAfter: number;

  @Column({ type: 'varchar', length: 64, nullable: true })
  saleId: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  documentCode: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
