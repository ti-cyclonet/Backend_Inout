import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { PurchaseRecord } from '../purchases/entities/purchase-record.entity';
import { Material } from '../materials/entities/material.entity';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { todayCo } from '../credit/credit.service';
import { LotAllocation } from './entities/lot-allocation.entity';
import { LotPick, LotState, lotLabel, normalizeLots, planFefo } from './fefo';

export interface LotSource {
  /** ADJUST = documento de salida de inventario (baja, merma, obsequio…). */
  type: 'SALE' | 'ORDER' | 'ADJUST';
  id: string;
  code?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  date?: string | null;
}

const num = (v: unknown) => Number(v) || 0;
const day = (v: any): string | null => (v ? (typeof v === 'string' ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10)) : null);
const ddmmyyyy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Lotes de los materiales (cada compra es un lote) y su consumo FEFO en ventas y pedidos. */
@Injectable()
export class LotsService {
  constructor(private readonly dataSource: DataSource) {}

  private toState(r: PurchaseRecord): LotState {
    return {
      id: r.strId,
      code: r.strLotCode || null,
      expiration: day(r.dtmExpirationDate),
      date: day(r.dtmDate) || '',
      quantity: num(r.fltQuantity),
      remaining: r.fltRemaining === null || r.fltRemaining === undefined ? null : num(r.fltRemaining),
    };
  }

  private rows(manager: EntityManager, tenantId: string, materialId: string, lock: boolean) {
    return manager.find(PurchaseRecord, {
      where: { strTenantId: tenantId, strMaterialId: materialId, bolVoided: false },
      order: { dtmDate: 'DESC', dtmCreationDate: 'DESC' },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
  }

  /** Lotes con su saldo cuadrado contra el stock (y guarda los saldos que cambiaron si persist). */
  private async normalized(manager: EntityManager, tenantId: string, materialId: string, onHand: number, opts: { lock: boolean; persist: boolean }) {
    const rows = await this.rows(manager, tenantId, materialId, opts.lock);
    const { lots, changed } = normalizeLots(rows.map((r) => this.toState(r)), onHand);
    if (opts.persist && changed.length) {
      for (const l of lots.filter((x) => changed.includes(x.id))) {
        await manager.update(PurchaseRecord, { strId: l.id, strTenantId: tenantId }, { fltRemaining: l.remaining });
      }
    }
    return { rows, lots };
  }

  /**
   * Descuenta `quantity` de los lotes del material (FEFO o el lote elegido) y
   * registra de dónde salió. `onHand` es el stock ANTES de esta salida.
   * Bloquea la venta si solo quedan unidades de un lote vencido.
   */
  async allocate(
    manager: EntityManager,
    tenantId: string,
    line: { materialId: string; materialName?: string; quantity: number; onHand: number; preferredLotId?: string | null },
    source: LotSource,
    opts: { lock?: boolean; allowExpired?: boolean } = {},
  ): Promise<LotPick[]> {
    const today = todayCo();
    const { lots } = await this.normalized(manager, tenantId, line.materialId, line.onHand, { lock: opts.lock !== false, persist: true });
    if (line.preferredLotId && !lots.some((l) => l.id === line.preferredLotId && l.remaining > 0)) {
      throw new BadRequestException(`El lote elegido de ${line.materialName || 'este material'} ya no tiene unidades.`);
    }
    const plan = planFefo(lots, line.onHand, line.quantity, today, line.preferredLotId);
    if (plan.expired && !opts.allowExpired) {
      const e = plan.expired;
      throw new BadRequestException(
        `${line.materialName || 'Un material'}: el lote ${e.code || `de la compra del ${ddmmyyyy(e.date)}`} venció el ${ddmmyyyy(e.expiration!)}. ` +
        'No se puede vender. Dale de baja en Materiales › Entradas y salidas (motivo «Vencimiento») o elige otro lote.',
      );
    }
    const byId = new Map(lots.map((l) => [l.id, l]));
    for (const p of plan.picks) {
      if (!p.lotId) continue;
      const l = byId.get(p.lotId)!;
      l.remaining = Math.round((l.remaining - p.quantity) * 100) / 100;
      await manager.update(PurchaseRecord, { strId: p.lotId, strTenantId: tenantId }, { fltRemaining: l.remaining });
    }
    await manager.save(LotAllocation, plan.picks.map((p) => manager.create(LotAllocation, {
      strTenantId: tenantId,
      strMaterialId: line.materialId,
      strLotId: p.lotId,
      strLotCode: p.code,
      dtmExpirationDate: p.expiration,
      strSourceType: source.type,
      strSourceId: source.id,
      strSourceCode: source.code?.slice(0, 60) || null,
      strCustomerId: source.customerId ? String(source.customerId).slice(0, 100) : null,
      strCustomerName: source.customerName?.slice(0, 150) || null,
      fltQuantity: p.quantity,
      dtmDate: (source.date || today).slice(0, 10),
    })));
    return plan.picks;
  }

  /**
   * Lote vencido con saldo para una baja por vencimiento: el elegido (debe estar
   * vencido) o el que venció primero. null si el material no tiene vencidos.
   */
  async expiredLot(manager: EntityManager, tenantId: string, materialId: string, onHand: number, lotId?: string | null) {
    const today = todayCo();
    const { lots } = await this.normalized(manager, tenantId, materialId, onHand, { lock: true, persist: true });
    const expired = lots.filter((l) => l.remaining > 0 && !!l.expiration && l.expiration < today).sort((a, b) => (a.expiration! < b.expiration! ? -1 : 1));
    if (lotId) return expired.find((l) => l.id === lotId) || null;
    return expired[0] || null;
  }

  /** Venta anulada / pedido cancelado: las unidades vuelven a sus lotes. */
  async reverse(manager: EntityManager, tenantId: string, sourceType: LotSource['type'], sourceId: string): Promise<number> {
    const allocs = await manager.find(LotAllocation, { where: { strTenantId: tenantId, strSourceType: sourceType, strSourceId: sourceId, blnReversed: false } });
    for (const a of allocs) {
      if (a.strLotId) {
        const lot = await manager.findOne(PurchaseRecord, { where: { strId: a.strLotId, strTenantId: tenantId }, lock: { mode: 'pessimistic_write' } });
        if (lot && !lot.bolVoided && lot.fltRemaining !== null && lot.fltRemaining !== undefined) {
          lot.fltRemaining = Math.min(num(lot.fltQuantity), Math.round((num(lot.fltRemaining) + num(a.fltQuantity)) * 100) / 100);
          await manager.update(PurchaseRecord, { strId: lot.strId, strTenantId: tenantId }, { fltRemaining: lot.fltRemaining });
        }
      }
      a.blnReversed = true;
    }
    if (allocs.length) await manager.save(LotAllocation, allocs);
    return allocs.length;
  }

  /** Texto para el Kardex: « · Lote L-1 (2), L-2 (1)» (solo los lotes con número o vencimiento). */
  static notes(picks: LotPick[] | null | undefined): string {
    const tracked = (picks || []).filter((p) => p.lotId);
    if (!tracked.length) return '';
    const one = tracked.length === 1 && (picks || []).length === 1;
    return ` · Lote ${tracked.map((p) => (one ? lotLabel(p) : `${lotLabel(p)} (${p.quantity})`)).join(', ')}`;
  }

  // ───────────────────────── Consultas ─────────────────────────

  private async material(tenantId: string, materialId: string) {
    const m = await this.dataSource.manager.findOne(Material, { where: { strId: materialId, strTenantId: tenantId } });
    if (!m) throw new NotFoundException('Material no encontrado');
    return m;
  }

  /** Lotes del material con su saldo, lo vendido, lo dado de baja y el stock sin lote. */
  async list(tenantId: string, materialId: string) {
    const m = await this.material(tenantId, materialId);
    const onHand = num(m.ingQuantity);
    const { rows, lots } = await this.normalized(this.dataSource.manager, tenantId, materialId, onHand, { lock: false, persist: false });
    const supplierIds = [...new Set(rows.map((r) => r.strSupplierId).filter(Boolean))];
    const suppliers = supplierIds.length ? await this.dataSource.manager.find(Supplier, { where: { strId: In(supplierIds) } }) : [];
    const supplierName = new Map(suppliers.map((s) => [s.strId, s.strName]));
    const sold = lots.length
      ? await this.dataSource.manager.createQueryBuilder(LotAllocation, 'a')
          .select('a.strLotId', 'lotId')
          .addSelect(`SUM(CASE WHEN a.strSourceType <> 'ADJUST' THEN a.fltQuantity ELSE 0 END)`, 'qty')
          .addSelect(`COUNT(DISTINCT CASE WHEN a.strSourceType <> 'ADJUST' THEN a.strSourceId END)`, 'docs')
          .addSelect(`SUM(CASE WHEN a.strSourceType = 'ADJUST' THEN a.fltQuantity ELSE 0 END)`, 'outQty')
          .addSelect(`COUNT(DISTINCT CASE WHEN a.strSourceType = 'ADJUST' THEN a.strSourceId END)`, 'outDocs')
          .where('a.strTenantId = :tenantId AND a.strLotId IN (:...ids) AND a.blnReversed = false', { tenantId, ids: lots.map((l) => l.id) })
          .groupBy('a.strLotId').getRawMany()
      : [];
    const soldBy = new Map(sold.map((s) => [s.lotId, { qty: num(s.qty), docs: num(s.docs), outQty: num(s.outQty), outDocs: num(s.outDocs) }]));
    const today = todayCo();
    const inLots = lots.reduce((s, l) => s + l.remaining, 0);
    return {
      materialId,
      materialName: m.strName,
      unit: m.strUnitMeasure || null,
      onHand,
      untracked: Math.max(0, Math.round((onHand - inLots) * 100) / 100),
      lots: rows.map((r) => {
        const l = lots.find((x) => x.id === r.strId)!;
        const s = soldBy.get(r.strId);
        return {
          id: r.strId,
          code: l.code,
          date: l.date,
          expiration: l.expiration,
          expired: !!l.expiration && l.expiration < today,
          quantity: l.quantity,
          remaining: l.remaining,
          sold: s?.qty || 0,
          documents: s?.docs || 0,
          /** Lo que salió por documentos de inventario (vencimiento, merma, obsequio…): no son ventas. */
          writtenOff: s?.outQty || 0,
          writeOffDocuments: s?.outDocs || 0,
          supplier: supplierName.get(r.strSupplierId) || null,
          document: r.strDocument || null,
        };
      }),
    };
  }

  /** Lotes con saldo y el que tomaría FEFO, para el selector de la venta. */
  async options(tenantId: string, materialId: string, quantity?: number) {
    const data = await this.list(tenantId, materialId);
    const available = data.lots.filter((l) => l.remaining > 0).sort((a, b) =>
      a.expired !== b.expired ? (a.expired ? 1 : -1)
        : (a.expiration || '9999') < (b.expiration || '9999') ? -1 : (a.expiration || '9999') > (b.expiration || '9999') ? 1 : a.date < b.date ? -1 : 1);
    const q = Math.max(0, num(quantity) || 1);
    const { lots } = await this.normalized(this.dataSource.manager, tenantId, materialId, data.onHand, { lock: false, persist: false });
    const plan = planFefo(lots, data.onHand, q, todayCo());
    return { ...data, lots: available, fefo: plan.picks, blockedByExpired: !!plan.expired };
  }

  /** A quién y en qué documento salió un lote. */
  async movements(tenantId: string, lotId: string) {
    const lot = await this.dataSource.manager.findOne(PurchaseRecord, { where: { strId: lotId, strTenantId: tenantId } });
    if (!lot) throw new NotFoundException('Lote no encontrado');
    const rows = await this.dataSource.manager.find(LotAllocation, {
      where: { strTenantId: tenantId, strLotId: lotId },
      order: { dtmCreationDate: 'DESC' },
      take: 500,
    });
    return rows.map((a) => ({
      sourceType: a.strSourceType,
      sourceId: a.strSourceId,
      code: a.strSourceCode,
      date: day(a.dtmDate),
      customerId: a.strCustomerId,
      customerName: a.strCustomerName,
      quantity: num(a.fltQuantity),
      reversed: a.blnReversed,
    }));
  }

  /** Lotes que salieron en una venta o pedido. */
  async bySource(tenantId: string, sourceId: string) {
    const rows = await this.dataSource.manager.find(LotAllocation, { where: { strTenantId: tenantId, strSourceId: sourceId } });
    return rows.map((a) => ({ materialId: a.strMaterialId, lotId: a.strLotId, code: a.strLotCode, expiration: day(a.dtmExpirationDate), quantity: num(a.fltQuantity), reversed: a.blnReversed }));
  }

  /** Corrige el número de lote de una compra. */
  async updateCode(tenantId: string, lotId: string, code: string | null) {
    const lot = await this.dataSource.manager.findOne(PurchaseRecord, { where: { strId: lotId, strTenantId: tenantId } });
    if (!lot) throw new NotFoundException('Lote no encontrado');
    lot.strLotCode = (code || '').trim().slice(0, 60) || null;
    await this.dataSource.manager.update(PurchaseRecord, { strId: lotId, strTenantId: tenantId }, { strLotCode: lot.strLotCode });
    return { id: lotId, code: lot.strLotCode };
  }
}
