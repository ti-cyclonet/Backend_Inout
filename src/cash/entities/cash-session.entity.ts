import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type CashSessionStatus = 'OPEN' | 'CLOSED';

/**
 * Una caja abierta por un usuario (su turno): base inicial, lo que cobró y el
 * cierre (Z) con el efectivo contado y la diferencia. Al cerrar se guarda el
 * resumen tal como quedó (`closingSummary`), para repetir la Z igual después.
 */
@Entity({ name: 'cash_sessions', schema: 'manufacturing' })
@Index(['tenantId', 'status'])
@Index(['tenantId', 'openedAt'])
export class CashSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  /** Consecutivo del negocio: CJ-00001. */
  @Column({ type: 'varchar', length: 20 })
  code: string;

  /** Nombre de la caja ("Caja principal", "Caja 2"). */
  @Column({ type: 'varchar', length: 60 })
  registerName: string;

  @Column({ type: 'varchar', length: 10, default: 'OPEN' })
  status: CashSessionStatus;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  openingCash: number;

  @CreateDateColumn({ type: 'timestamptz' })
  openedAt: Date;

  @Column({ type: 'varchar', length: 100, nullable: true })
  openedByUserId: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  openedByEmail: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  closedByEmail: string | null;

  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  expectedCash: number | null;

  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  countedCash: number | null;

  /** Contado − esperado: positivo sobra, negativo falta. */
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  difference: number | null;

  @Column({ type: 'jsonb', nullable: true })
  closingSummary: any;

  @Column({ type: 'text', nullable: true })
  notes: string | null;
}
