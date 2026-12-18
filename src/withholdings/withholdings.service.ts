import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Between, DataSource, EntityManager, In, IsNull, MoreThan } from 'typeorm';
import { WithholdingConcept } from './entities/withholding-concept.entity';
import { CreateWithholdingConceptDto, UpdateWithholdingConceptDto } from './dto/withholdings.dto';
import {
  AppliedWithholding, MAX_CONCEPTS, PERIOD_RATE_PARAM, PRESETS, PeriodTaxParams, TYPE_LABEL, UVT_PARAM, WithholdingConceptLike, WithholdingType,
  computeWithholdings, conceptError, effectiveConcept, periodTaxParams, round2,
} from './withholdings.rules';
import { PurchaseInvoice } from '../payables/entities/purchase-invoice.entity';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { Sale } from '../sales/entities/sale.entity';
import { BusinessParamsService } from '../config/business-params.service';

const num = (v: unknown) => Number(v) || 0;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Fila agrupada por concepto (para declarar): tipo, concepto, base y valor retenido. */
export interface ConceptTotal { type: WithholdingType; typeLabel: string; name: string; dianCode: string | null; rate: number; base: number; amount: number; count: number }
/** Fila agrupada por tercero (proveedor o cliente). */
export interface PartyTotal { id: string | null; name: string; documentNumber: string | null; amount: number; count: number }

/**
 * Maestro de retenciones del negocio, cálculo para compras y ventas, informe
 * del periodo (para declarar) y certificado de retención por proveedor.
 */
@Injectable()
export class WithholdingsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly params: BusinessParamsService,
  ) {}

  /** UVT y tarifas generales del período activo (de Authoriza). */
  async period(tenantId: string): Promise<PeriodTaxParams> {
    return periodTaxParams(await this.params.getParams(tenantId));
  }

  // ── Maestro ──

  async list(tenantId: string) {
    const [rows, period] = await Promise.all([
      this.dataSource.manager.find(WithholdingConcept, { where: { tenantId }, order: { type: 'ASC', name: 'ASC' } }),
      this.period(tenantId),
    ]);
    return {
      concepts: rows.map((r) => this.plain(r, period)),
      presets: PRESETS,
      /** Lo que el período aporta (0 = no está configurado en sus parámetros). */
      period: { ...period, params: { uvt: UVT_PARAM.label, fuente: PERIOD_RATE_PARAM.FUENTE!.label, ica: PERIOD_RATE_PARAM.ICA!.label } },
    };
  }

  async create(tenantId: string, dto: CreateWithholdingConceptDto) {
    const err = conceptError(dto);
    if (err) throw new BadRequestException(err);
    const repo = this.dataSource.getRepository(WithholdingConcept);
    if ((await repo.count({ where: { tenantId } })) >= MAX_CONCEPTS) throw new BadRequestException(`Máximo ${MAX_CONCEPTS} conceptos de retención.`);
    await this.assertUniqueName(tenantId, dto.name);
    const row = await repo.save(repo.create({
      tenantId, type: dto.type, name: dto.name.trim(), dianCode: dto.dianCode?.trim() || null,
      usePeriodRate: !!dto.usePeriodRate, rate: dto.usePeriodRate ? null : String(dto.rate),
      minBaseUvt: String(round2(dto.minBaseUvt ?? 0)), appliesTo: dto.appliesTo, active: true,
    }));
    return this.plain(row, await this.period(tenantId));
  }

  async update(tenantId: string, id: string, dto: UpdateWithholdingConceptDto) {
    const repo = this.dataSource.getRepository(WithholdingConcept);
    const row = await repo.findOne({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Concepto de retención no encontrado');
    const next = {
      type: row.type,
      name: dto.name !== undefined ? dto.name.trim() : row.name,
      usePeriodRate: dto.usePeriodRate !== undefined ? dto.usePeriodRate : row.usePeriodRate,
      rate: dto.rate !== undefined ? dto.rate : row.rate === null ? null : num(row.rate),
      minBaseUvt: dto.minBaseUvt !== undefined ? dto.minBaseUvt : num(row.minBaseUvt),
      appliesTo: dto.appliesTo ?? row.appliesTo,
      dianCode: dto.dianCode !== undefined ? dto.dianCode.trim() || null : row.dianCode,
    };
    const err = conceptError(next);
    if (err) throw new BadRequestException(err);
    if (next.name.toLowerCase() !== row.name.toLowerCase()) await this.assertUniqueName(tenantId, next.name, id);
    Object.assign(row, {
      name: next.name, usePeriodRate: !!next.usePeriodRate, rate: next.usePeriodRate || next.rate === null ? null : String(next.rate),
      minBaseUvt: String(round2(next.minBaseUvt)), appliesTo: next.appliesTo, dianCode: next.dianCode,
      ...(dto.active !== undefined ? { active: dto.active } : {}),
    });
    return this.plain(await repo.save(row), await this.period(tenantId));
  }

  private async assertUniqueName(tenantId: string, name: string, exceptId?: string) {
    const q = this.dataSource.getRepository(WithholdingConcept).createQueryBuilder('c')
      .where('c.tenantId = :tenantId AND LOWER(c.name) = LOWER(:name)', { tenantId, name: name.trim() });
    if (exceptId) q.andWhere('c.id <> :exceptId', { exceptId });
    if (await q.getOne()) throw new ConflictException(`Ya existe la retención «${name.trim()}».`);
  }

  // ── Cálculo ──

  /**
   * Retenciones de un documento (compra o venta) con los conceptos elegidos.
   * Los que no llegan a la base mínima no aplican. Sin conceptos: [].
   */
  async resolve(
    manager: EntityManager, tenantId: string, ids: string[] | null | undefined, side: 'COMPRAS' | 'VENTAS', amounts: { taxable: number; tax: number },
    params?: Record<string, any>,
  ): Promise<AppliedWithholding[]> {
    const unique = [...new Set((ids || []).filter(Boolean))];
    if (!unique.length) return [];
    const rows = await manager.find(WithholdingConcept, { where: { id: In(unique), tenantId } });
    if (rows.length !== unique.length) throw new BadRequestException('Una de las retenciones no existe.');
    try {
      const period = params ? periodTaxParams(params) : await this.period(tenantId);
      return computeWithholdings(rows.map((r) => this.like(r)), side, amounts, period);
    } catch (e: any) {
      throw new BadRequestException(e.message);
    }
  }

  // ── Informe y certificado ──

  /**
   * Retenciones del periodo: las que el negocio practicó en sus compras (a
   * declarar y pagar) y las que le practicaron sus clientes (anticipo).
   */
  async report(tenantId: string, from: string, to: string) {
    this.assertRange(from, to);
    const m = this.dataSource.manager;
    const invoices = await m.find(PurchaseInvoice, {
      where: { tenantId, date: Between(from, to) as any, voidedAt: IsNull(), withheldTotal: MoreThan(0) as any },
      order: { date: 'ASC', code: 'ASC' },
    });
    const suppliers = await this.suppliers(tenantId, invoices.map((i) => i.supplierId));
    const sales = await m.find(Sale, {
      where: { strTenantId: tenantId, dtmDate: Between(from, to) as any, dtmVoidedAt: IsNull(), withheldTotal: MoreThan(0) as any },
      order: { dtmDate: 'ASC' },
    });
    const purchases = this.group(invoices.map((i) => ({
      list: i.withholdings || [],
      party: { id: i.supplierId, name: suppliers.get(i.supplierId)?.strName || 'Proveedor', documentNumber: suppliers.get(i.supplierId)?.strDocumentNumber || null },
    })));
    const salesG = this.group(sales.map((s) => ({
      list: s.withholdings || [],
      party: { id: s.strCustomerId || null, name: s.customerName || 'Cliente', documentNumber: null },
    })));
    return {
      from, to,
      purchases: { ...purchases, documents: invoices.map((i) => ({ id: i.id, code: i.code, date: i.date, supplier: suppliers.get(i.supplierId)?.strName || 'Proveedor', supplierInvoiceNumber: i.supplierInvoiceNumber, total: num(i.total), withheld: num(i.withheldTotal) })) },
      sales: { ...salesG, documents: sales.map((s) => ({ id: s.strId, code: s.strInvoiceCode, date: String(s.dtmDate).slice(0, 10), customer: s.customerName, total: num(s.total), withheld: num(s.withheldTotal) })) },
    };
  }

  /** Certificado de retención de un proveedor en el periodo: lo retenido por concepto. */
  async certificate(tenantId: string, supplierId: string, from: string, to: string) {
    this.assertRange(from, to);
    const m = this.dataSource.manager;
    const supplier = await m.findOne(Supplier, { where: { strId: supplierId, strTenantId: tenantId } });
    if (!supplier) throw new NotFoundException('Proveedor no encontrado');
    const invoices = await m.find(PurchaseInvoice, {
      where: { tenantId, supplierId, date: Between(from, to) as any, voidedAt: IsNull(), withheldTotal: MoreThan(0) as any },
      order: { date: 'ASC' },
    });
    const g = this.group(invoices.map((i) => ({ list: i.withholdings || [], party: { id: supplierId, name: supplier.strName, documentNumber: supplier.strDocumentNumber } })));
    return {
      from, to,
      supplier: { id: supplier.strId, name: supplier.strName, documentType: supplier.strDocumentType || null, documentNumber: supplier.strDocumentNumber || null, address: supplier.strAddress || null, city: supplier.strCity || null },
      byConcept: g.byConcept, total: g.total,
      documents: invoices.map((i) => ({ code: i.code, date: i.date, supplierInvoiceNumber: i.supplierInvoiceNumber, withheld: num(i.withheldTotal) })),
    };
  }

  private group(docs: { list: AppliedWithholding[]; party: { id: string | null; name: string; documentNumber: string | null } }[]) {
    const concepts = new Map<string, ConceptTotal>();
    const parties = new Map<string, PartyTotal>();
    let total = 0;
    for (const d of docs) {
      for (const w of d.list) {
        const key = `${w.type}|${w.name}|${w.rate}`;
        const c = concepts.get(key) || { type: w.type, typeLabel: TYPE_LABEL[w.type], name: w.name, dianCode: w.dianCode, rate: w.rate, base: 0, amount: 0, count: 0 };
        c.base = round2(c.base + num(w.base));
        c.amount = round2(c.amount + num(w.amount));
        c.count++;
        concepts.set(key, c);
        total = round2(total + num(w.amount));
      }
      const amount = round2(d.list.reduce((s, w) => s + num(w.amount), 0));
      const pk = d.party.id || `name:${d.party.name}`;
      const p = parties.get(pk) || { ...d.party, amount: 0, count: 0 };
      p.amount = round2(p.amount + amount);
      p.count++;
      parties.set(pk, p);
    }
    const order: Record<WithholdingType, number> = { FUENTE: 0, IVA: 1, ICA: 2 };
    return {
      total,
      byType: (['FUENTE', 'IVA', 'ICA'] as WithholdingType[]).map((t) => ({ type: t, label: TYPE_LABEL[t], amount: round2([...concepts.values()].filter((c) => c.type === t).reduce((s, c) => s + c.amount, 0)) })),
      byConcept: [...concepts.values()].sort((a, b) => order[a.type] - order[b.type] || b.amount - a.amount),
      byParty: [...parties.values()].sort((a, b) => b.amount - a.amount),
    };
  }

  private assertRange(from: string, to: string) {
    if (!DAY.test(from || '') || !DAY.test(to || '') || from > to) throw new BadRequestException('Elige un periodo válido (desde ≤ hasta).');
    if (Date.parse(to) - Date.parse(from) > 400 * 86400000) throw new BadRequestException('El periodo va hasta un año.');
  }

  private async suppliers(tenantId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = unique.length ? await this.dataSource.manager.find(Supplier, { where: { strId: In(unique), strTenantId: tenantId } }) : [];
    return new Map(rows.map((s) => [s.strId, s]));
  }

  private like(r: WithholdingConcept): WithholdingConceptLike {
    return {
      id: r.id, type: r.type, name: r.name, dianCode: r.dianCode, rate: r.rate === null ? null : num(r.rate), usePeriodRate: !!r.usePeriodRate,
      minBaseUvt: num(r.minBaseUvt), appliesTo: r.appliesTo, active: r.active,
    };
  }

  /** El concepto con lo que vale hoy: tarifa efectiva y base mínima en pesos (o qué le falta al período). */
  private plain(r: WithholdingConcept, period: PeriodTaxParams) {
    const like = this.like(r);
    const eff = effectiveConcept(like, period);
    return {
      ...like,
      typeLabel: TYPE_LABEL[r.type],
      effectiveRate: 'problem' in eff ? null : eff.rate,
      minBase: 'problem' in eff ? null : eff.minBase,
      problem: 'problem' in eff ? eff.problem : null,
    };
  }
}
