import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Programa de puntos del negocio: cómo se ganan, cuánto valen y cuándo vencen. */
@Entity({ name: 'loyalty_settings', schema: 'manufacturing' })
@Index(['tenantId'], { unique: true })
export class LoyaltySetting {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  @Column({ type: 'boolean', default: false })
  enabled: boolean;

  /** Cada cuántos pesos de compra se gana 1 punto. */
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 1000 })
  pesosPerPoint: number;

  /** Puntos extra por cada compra (0 = ninguno). */
  @Column({ type: 'int', default: 0 })
  pointsPerPurchase: number;

  /** Cuántos pesos vale 1 punto al redimirlo. */
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 10 })
  pointValue: number;

  /** Mínimo de puntos para poder redimir. */
  @Column({ type: 'int', default: 100 })
  minRedeem: number;

  /** Los puntos vencen si el cliente no compra en estos meses (0 = no vencen). */
  @Column({ type: 'int', default: 12 })
  expiryMonths: number;

  @Column({ type: 'varchar', length: 150, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
