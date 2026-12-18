import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/** Una línea del documento, como quedó al registrarlo. */
export interface InventoryDocumentLine {
  itemType: 'material' | 'composite' | 'product';
  itemId: string;
  code: string | null;
  name: string;
  unit: string | null;
  quantity: number;
  unitCost: number;
  total: number;
  /** Stock antes y después del documento. */
  stockBefore: number;
  stockAfter: number;
  /** Lotes de los que salió (salidas de materiales con lotes). */
  lots?: { lotId: string | null; code: string | null; expiration: string | null; quantity: number }[];
}

/**
 * Documento de entrada o salida de inventario con consecutivo (ENT-00001,
 * SAL-00001): reemplaza las salidas sueltas del Kardex. Cada línea deja su
 * movimiento en inventory_movements (strReferenceId = id del documento).
 */
@Entity({ name: 'inventory_documents', schema: 'manufacturing' })
@Index(['tenantId', 'type', 'date'])
@Index(['tenantId', 'code'], { unique: true })
export class InventoryDocument {
  /** Se asigna antes de guardar: los lotes y movimientos lo referencian. */
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'varchar', length: 20 })
  code: string;

  /** IN | OUT */
  @Column({ type: 'varchar', length: 3 })
  type: string;

  @Column({ type: 'uuid', nullable: true })
  reasonId: string | null;

  @Column({ type: 'varchar', length: 60 })
  reasonName: string;

  @Column({ type: 'varchar', length: 10, default: 'GENERAL' })
  reasonKind: string;

  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  lines: InventoryDocumentLine[];

  /** Valor al costo. */
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  total: number;

  /** ACTIVE | VOIDED */
  @Column({ type: 'varchar', length: 10, default: 'ACTIVE' })
  status: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  createdBy: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  voidReason: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  voidedBy: string | null;

  @Column({ type: 'timestamp', nullable: true })
  voidedAt: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
