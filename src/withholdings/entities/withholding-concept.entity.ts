import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { WithholdingSide, WithholdingType } from '../withholdings.rules';

/** Concepto de retención del negocio (maestro): tipo, tarifa, base mínima y código DIAN. */
@Entity({ name: 'withholding_concepts', schema: 'manufacturing' })
@Index(['tenantId', 'active'])
export class WithholdingConcept {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  tenantId: string;

  /** FUENTE | IVA | ICA */
  @Column({ type: 'varchar', length: 6 })
  type: WithholdingType;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  /** Código del concepto en la DIAN o en el municipio (opcional). */
  @Column({ type: 'varchar', length: 20, nullable: true })
  dianCode: string | null;

  /** Tarifa en %. */
  @Column({ type: 'numeric', precision: 8, scale: 4 })
  rate: string;

  /** Base mínima en pesos (desde la que se retiene). */
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 })
  minBase: string;

  /** COMPRAS | VENTAS | AMBAS */
  @Column({ type: 'varchar', length: 8, default: 'AMBAS' })
  appliesTo: WithholdingSide;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
