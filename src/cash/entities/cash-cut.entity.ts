import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Corte de caja: X (parcial, la caja sigue abierta) o Z (cierre). Guarda el
 * resumen de ese momento, para poder repetir (reimprimir) el corte igual.
 */
@Entity({ name: 'cash_cuts', schema: 'manufacturing' })
@Index(['tenantId', 'sessionId'])
export class CashCut {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'uuid' })
  sessionId: string;

  /** X | Z */
  @Column({ type: 'varchar', length: 1 })
  kind: string;

  /** Número del corte dentro de la caja (X1, X2…; la Z es la última). */
  @Column({ type: 'int' })
  number: number;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  expectedCash: number;

  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  countedCash: number | null;

  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  difference: number | null;

  @Column({ type: 'jsonb' })
  summary: any;

  @Column({ type: 'varchar', length: 150, nullable: true })
  createdByEmail: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
