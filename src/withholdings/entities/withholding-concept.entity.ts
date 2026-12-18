import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { WithholdingSide, WithholdingType } from '../withholdings.rules';

/**
 * Concepto de retención del negocio (maestro): tipo, tarifa (propia o la del
 * período), base mínima en UVT y código DIAN.
 */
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

  /** Tarifa propia en %; null si usa la del período. */
  @Column({ type: 'numeric', precision: 8, scale: 4, nullable: true })
  rate: string | null;

  /** Usa la tarifa general del período (RETENCION_FUENTE / RETENCION_ICA). */
  @Column({ type: 'boolean', default: false })
  usePeriodRate: boolean;

  /** Base mínima en UVT; se pasa a pesos con VALOR_UVT del período. */
  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  minBaseUvt: string;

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
