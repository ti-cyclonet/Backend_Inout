import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Saldo de puntos de un cliente del negocio. */
@Entity({ name: 'loyalty_accounts', schema: 'manufacturing' })
@Index(['tenantId', 'customerId'], { unique: true })
@Index(['tenantId', 'balance'])
export class LoyaltyAccount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'varchar', length: 64 })
  customerId: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  customerName: string | null;

  @Column({ type: 'int', default: 0 })
  balance: number;

  @Column({ type: 'int', default: 0 })
  earnedTotal: number;

  @Column({ type: 'int', default: 0 })
  redeemedTotal: number;

  /** Última compra o ajuste (de aquí cuenta el vencimiento). */
  @Column({ type: 'timestamp', nullable: true })
  lastActivityAt: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
