import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Motivo de entrada o salida de inventario, propio de cada negocio. */
@Entity({ name: 'inventory_reasons', schema: 'manufacturing' })
@Index(['tenantId', 'type'])
export class InventoryReason {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  /** IN | OUT */
  @Column({ type: 'varchar', length: 3 })
  type: string;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  /** GENERAL | EXPIRY (baja por vencimiento: sale de un lote vencido). */
  @Column({ type: 'varchar', length: 10, default: 'GENERAL' })
  kind: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
