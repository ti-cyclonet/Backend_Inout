import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Colección por temporada de una tienda (ver collection-rules.ts). Los
 * productos apuntan a ella con Product.strCollectionId.
 */
@Entity({ name: 'product_collections', schema: 'manufacturing' })
@Index(['tenantId'])
export class Collection {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  tenantId: string;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'varchar', length: 300, nullable: true })
  description: string | null;

  /** Desde cuándo se vende en la tienda en línea (null = desde ya). */
  @Column({ type: 'timestamptz', nullable: true })
  startsAt: Date | null;

  /** Hasta cuándo (null = sin cierre). */
  @Column({ type: 'timestamptz', nullable: true })
  endsAt: Date | null;

  /** Anunciarla en la tienda ("Nueva colección" / "Próximamente"). */
  @Column({ type: 'boolean', default: true })
  showBanner: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
