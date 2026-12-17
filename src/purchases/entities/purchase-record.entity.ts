import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn } from 'typeorm';
import { Material } from '../../materials/entities/material.entity';
import { Supplier } from '../../suppliers/entities/supplier.entity';

@Entity({ name: 'purchase_records', schema: 'manufacturing' })
export class PurchaseRecord {
  @PrimaryGeneratedColumn('uuid')
  strId: string;

  @Column({ type: 'varchar', length: 100 })
  strTenantId: string;

  @Column({ type: 'uuid' })
  strMaterialId: string;

  @Column({ type: 'uuid' })
  strSupplierId: string;

  @Column({ type: 'date' })
  dtmDate: Date;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  fltQuantity: number;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  fltUnitPrice: number;

  @Column({ type: 'varchar', length: 255, nullable: true })
  strDocument: string;

  @Column({ type: 'date', nullable: true })
  dtmExpirationDate: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  dtmCreationDate: Date;

  /** Factura de compra a la que pertenece (las entradas sueltas de antes no tienen). */
  @Column({ type: 'uuid', nullable: true })
  strInvoiceId: string | null;

  /** La factura se anuló: el lote ya no cuenta (vencimientos, panel de compras). */
  @Column({ type: 'boolean', default: false })
  bolVoided: boolean;

  /** N° de lote del proveedor (opcional). */
  @Column({ type: 'varchar', length: 60, nullable: true })
  strLotCode: string | null;

  /** Lo que queda del lote en stock (FEFO). null = compra anterior a los lotes en la venta. */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  fltRemaining: number | null;

  @ManyToOne(() => Material)
  @JoinColumn({ name: 'strMaterialId' })
  material: Material;

  @ManyToOne(() => Supplier)
  @JoinColumn({ name: 'strSupplierId' })
  supplier: Supplier;
}
