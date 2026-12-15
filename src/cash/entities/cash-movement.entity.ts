import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Retiro, gasto pagado de la caja o ingreso de efectivo (ej. sencillo), con su recibo. */
@Entity({ name: 'cash_movements', schema: 'manufacturing' })
@Index(['tenantId', 'sessionId'])
export class CashMovement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'uuid' })
  sessionId: string;

  /** Recibo de caja: RC-00001. */
  @Column({ type: 'varchar', length: 20 })
  code: string;

  /** RETIRO | GASTO | INGRESO */
  @Column({ type: 'varchar', length: 10 })
  type: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: number;

  @Column({ type: 'varchar', length: 200 })
  reason: string;

  /** Quién recibe el dinero (retiro o gasto) o quién lo trae (ingreso). */
  @Column({ type: 'varchar', length: 120, nullable: true })
  person: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  createdByEmail: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
