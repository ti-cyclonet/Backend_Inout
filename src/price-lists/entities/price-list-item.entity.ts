import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Precio propio de un ítem en una lista, desde cierta cantidad (escala). */
@Entity({ name: 'price_list_items', schema: 'manufacturing' })
@Index(['listId'])
@Index(['tenantId', 'itemType', 'itemId'])
export class PriceListItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'uuid' })
  listId: string;

  /** product | material | material_t | kit */
  @Column({ type: 'varchar', length: 12 })
  itemType: string;

  @Column({ type: 'varchar', length: 36 })
  itemId: string;

  /** La escala aplica desde esta cantidad (1 = siempre). */
  @Column({ type: 'numeric', precision: 12, scale: 2, default: 1 })
  minQuantity: string;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  price: string;
}
