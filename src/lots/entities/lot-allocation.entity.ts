import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * De qué lote (compra) salió cada material de una venta o pedido: responde
 * «¿a quién le vendí el lote X?» y permite devolverlo al mismo lote al anular.
 * strLotId null = salió de stock sin lote.
 */
@Entity({ name: 'lot_allocations', schema: 'manufacturing' })
@Index(['strTenantId', 'strLotId'])
@Index(['strTenantId', 'strSourceId'])
export class LotAllocation {
  @PrimaryGeneratedColumn('uuid')
  strId: string;

  @Column({ type: 'varchar', length: 100 })
  strTenantId: string;

  @Column({ type: 'uuid' })
  strMaterialId: string;

  /** purchase_records.strId */
  @Column({ type: 'uuid', nullable: true })
  strLotId: string | null;

  @Column({ type: 'varchar', length: 60, nullable: true })
  strLotCode: string | null;

  @Column({ type: 'date', nullable: true })
  dtmExpirationDate: string | null;

  /** SALE (venta directa) u ORDER (pedido entregado). */
  @Column({ type: 'varchar', length: 20 })
  strSourceType: string;

  @Column({ type: 'uuid' })
  strSourceId: string;

  @Column({ type: 'varchar', length: 60, nullable: true })
  strSourceCode: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  strCustomerId: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  strCustomerName: string | null;

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  fltQuantity: number;

  @Column({ type: 'date' })
  dtmDate: string;

  /** La venta se anuló o el pedido se canceló: las unidades volvieron al lote. */
  @Column({ type: 'boolean', default: false })
  blnReversed: boolean;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  dtmCreationDate: Date;
}
