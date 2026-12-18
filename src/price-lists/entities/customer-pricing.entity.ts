import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Lista de precios y descuento propio de un cliente. */
@Entity({ name: 'customer_pricing', schema: 'manufacturing' })
@Index(['tenantId', 'customerId'], { unique: true })
@Index(['tenantId', 'priceListId'])
export class CustomerPricing {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'varchar', length: 36 })
  customerId: string;

  /** Nombre del cliente al asignarle la lista (los clientes viven en Authoriza). */
  @Column({ type: 'varchar', length: 200, nullable: true })
  customerName: string | null;

  @Column({ type: 'uuid', nullable: true })
  priceListId: string | null;

  /** % de descuento propio del cliente (sobre el precio de su lista o el normal). */
  @Column({ type: 'numeric', precision: 5, scale: 2, default: 0 })
  discountPercent: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
