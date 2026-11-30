import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Enlace entre una TIENDA y el TALLER que le fabrica (dos negocios de InOut).
 * La tienda crea la invitación (código); el taller la acepta con ese código.
 * Ver supplier-links-rules.ts.
 */
@Entity({ name: 'supplier_links', schema: 'manufacturing' })
@Index(['storeTenantId', 'status'])
@Index(['workshopTenantId', 'status'])
export class SupplierLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Negocio que vende (crea la invitación). */
  @Column({ type: 'varchar', length: 255 })
  storeTenantId: string;

  /** Negocio que fabrica (null hasta que acepta). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  workshopTenantId: string | null;

  /** "TLR-7K3P9Q" */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 12 })
  inviteCode: string;

  /** PENDING | ACTIVE | REVOKED */
  @Column({ type: 'varchar', length: 10, default: 'PENDING' })
  status: string;

  /** Nombres al enlazarse (se muestran al otro negocio). */
  @Column({ type: 'varchar', length: 120, nullable: true })
  storeName: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  workshopName: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  acceptedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  /** Negocio que lo canceló (tienda o taller). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  revokedBy: string | null;
}
