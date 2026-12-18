import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { PurchaseInvoice } from './entities/purchase-invoice.entity';
import { SupplierPayment } from './entities/supplier-payment.entity';
import { PurchaseRecord } from '../purchases/entities/purchase-record.entity';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { Material } from '../materials/entities/material.entity';
import { InventoryMovement } from '../inventory-movements/entities/inventory-movement.entity';
import { CashActor, CashService } from '../cash/cash.service';
import { WithholdingsService } from '../withholdings/withholdings.service';
import { withheldTotal } from '../withholdings/withholdings.rules';
import { CreatePurchaseInvoiceDto, SupplierPaymentDto, VoidPurchaseInvoiceDto } from './dto/payables.dto';
import {
  aging, dayKey, daysToDue, dueDate, invoiceStatus, invoiceTotals, nextCode, paymentError, reverseEntry, round2, weightedEntry,
} from './payables-rules';

const lockTenant = (manager: EntityManager, tenantId: string, what: string) =>
  manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${what}:${tenantId}`]);
const money = (n: number) => `$ ${Math.round(Number(n) || 0).toLocaleString('es-CO')}`;
/** Hoy en Colombia (YYYY-MM-DD). */
const todayCo = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const num = (v: unknown) => Number(v) || 0;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type InvoiceFilter = 'open' | 'paid' | 'void' | 'all';

/**
 * Factura de compra y cuentas por pagar: registra la entrada de mercancía con su
 * encabezado (IVA, descuento, cargos, plazo), los abonos al proveedor y la
 * anulación de la compra completa.
 */
@Injectable()
export class PayablesService {
  constructor(
    @InjectRepository(PurchaseInvoice) private readonly invoices: Repository<PurchaseInvoice>,
    @InjectRepository(SupplierPayment) private readonly payments: Repository<SupplierPayment>,
    @InjectRepository(Supplier) private readonly suppliers: Repository<Supplier>,
    private readonly dataSource: DataSource,
    private readonly cash: CashService,
    private readonly withholdingsSvc: WithholdingsService,
  ) {}

  // ───────────────────────── Registrar ─────────────────────────

  async create(tenantId: string, actor: CashActor, dto: CreatePurchaseInvoiceDto, opts: { onCredit?: boolean; withholdings?: boolean } = {}) {
    const onCredit = opts.onCredit !== false;
    let totals;
    try {
      totals = invoiceTotals(dto.items, dto.discount, dto.tax, dto.charges);
    } catch (e: any) {
      throw new BadRequestException(e.message);
    }
    const typed = (dto.supplierInvoiceNumber || '').trim();
    const date = dayKey(dto.date);
    if (!opts.withholdings && dto.withholdingConceptIds?.length) {
      throw new BadRequestException('Las retenciones están desactivadas en tu negocio. Actívalas en Configuración › Funciones de mi negocio.');
    }

    return this.dataSource.transaction(async (manager) => {
      await lockTenant(manager, tenantId, 'purchase-invoices');
      const supplier = await manager.findOne(Supplier, { where: { strId: dto.supplierId, strTenantId: tenantId } });
      if (!supplier || supplier.strStatus !== 'active') throw new BadRequestException('Elige un proveedor activo.');

      // Proveedor que no factura: la compra lleva documento soporte con consecutivo propio
      let supportDocCode: string | null = null;
      if (opts.withholdings && supplier.blnRequiresSupportDoc) {
        const lastDs = await manager.createQueryBuilder(PurchaseInvoice, 'i')
          .where('i.tenantId = :tenantId AND i.supportDocCode IS NOT NULL', { tenantId })
          .orderBy('i.supportDocCode', 'DESC').getOne();
        supportDocCode = nextCode('DS', lastDs?.supportDocCode);
      }
      if (!typed && !supportDocCode) throw new BadRequestException('Escribe el número de la factura del proveedor.');
      const number = typed || supportDocCode!;
      if (typed) {
        const dup = await manager.createQueryBuilder(PurchaseInvoice, 'i')
          .where('i.tenantId = :tenantId AND i.supplierId = :sid AND i.status <> :void', { tenantId, sid: supplier.strId, void: 'ANULADA' })
          .andWhere('LOWER(i.supplierInvoiceNumber) = LOWER(:n)', { n: number }).getOne();
        if (dup) throw new BadRequestException(`La factura ${number} de ${supplier.strName} ya está registrada (${dup.code}).`);
      }

      // Retenciones: las elegidas o, si no se enviaron, las del proveedor
      const conceptIds = opts.withholdings ? dto.withholdingConceptIds ?? supplier.jsnWithholdingConceptIds ?? [] : [];
      const withholdings = await this.withholdingsSvc.resolve(manager, tenantId, conceptIds, 'COMPRAS', {
        taxable: round2(totals.subtotal - totals.discount), tax: totals.tax,
      });
      const withheld = withheldTotal(withholdings);
      const net = round2(totals.total - withheld);
      if (net < 0) throw new BadRequestException('Las retenciones no pueden superar el total de la factura.');

      const ids = [...new Set(dto.items.map((i) => i.materialId))];
      const materials = await manager.find(Material, { where: { strId: In(ids), strTenantId: tenantId }, lock: { mode: 'pessimistic_write' } });
      const byId = new Map(materials.filter((m) => !m.dtmDeletedAt).map((m) => [m.strId, m]));
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length) throw new BadRequestException('Uno de los materiales no existe o fue eliminado.');

      const term = onCredit ? dto.paymentTermDays ?? supplier.intPaymentTermDays ?? 0 : 0;
      const last = await manager.createQueryBuilder(PurchaseInvoice, 'i').where('i.tenantId = :tenantId', { tenantId })
        .orderBy('i.code', 'DESC').getOne();
      const invoice = await manager.save(PurchaseInvoice, manager.create(PurchaseInvoice, {
        tenantId,
        code: nextCode('FC', last?.code),
        supplierId: supplier.strId,
        supplierInvoiceNumber: number,
        date,
        paymentTermDays: term,
        dueDate: dueDate(date, term),
        ...totals,
        withholdings: withholdings.length ? withholdings : null,
        withheldTotal: withheld,
        supportDocCode,
        paid: onCredit ? 0 : net,
        status: invoiceStatus(net, onCredit ? 0 : net),
        notes: dto.notes?.trim() || null,
        createdByEmail: actor.email,
      }));

      for (const item of dto.items) {
        await manager.save(PurchaseRecord, manager.create(PurchaseRecord, {
          strTenantId: tenantId,
          strMaterialId: item.materialId,
          strSupplierId: supplier.strId,
          dtmDate: date as any,
          fltQuantity: item.quantity,
          fltUnitPrice: item.unitPrice,
          strDocument: number,
          dtmExpirationDate: (item.expirationDate ? dayKey(item.expirationDate) : null) as any,
          strLotCode: item.lotCode?.trim().slice(0, 60) || null,
          fltRemaining: item.quantity,
          strInvoiceId: invoice.id,
        }));
        const m = byId.get(item.materialId)!;
        const next = weightedEntry(num(m.ingQuantity), num(m.fltPrice), item.quantity, item.unitPrice);
        m.ingQuantity = next.stock;
        m.fltPrice = next.avgCost;
      }
      await manager.save(Material, [...byId.values()]);
      return this.plain(invoice, supplier.strName);
    });
  }

  // ───────────────────────── Consultar ─────────────────────────

  async list(tenantId: string, filter: InvoiceFilter = 'open', supplierId?: string, from?: string, to?: string) {
    const q = this.invoices.createQueryBuilder('i').where('i.tenantId = :tenantId', { tenantId });
    if (filter === 'open') q.andWhere('i.status IN (:...st)', { st: ['PENDIENTE', 'PARCIAL'] });
    else if (filter === 'paid') q.andWhere('i.status = :st', { st: 'PAGADA' });
    else if (filter === 'void') q.andWhere('i.status = :st', { st: 'ANULADA' });
    if (supplierId && UUID.test(supplierId)) q.andWhere('i.supplierId = :supplierId', { supplierId });
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) q.andWhere('i.date >= :from', { from });
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) q.andWhere('i.date <= :to', { to });
    q.orderBy(filter === 'open' ? 'i.dueDate' : 'i.date', filter === 'open' ? 'ASC' : 'DESC').addOrderBy('i.code', 'DESC').take(500);
    const rows = await q.getMany();
    const names = await this.supplierNames(tenantId, rows.map((r) => r.supplierId));
    return rows.map((r) => this.plain(r, names.get(r.supplierId)));
  }

  /** Total por pagar, vencido y por vencer en 7 días, y el saldo de cada proveedor. */
  async summary(tenantId: string) {
    const open = await this.invoices.find({ where: { tenantId, status: In(['PENDIENTE', 'PARCIAL']) } });
    const today = todayCo();
    const names = await this.supplierNames(tenantId, open.map((r) => r.supplierId));
    const bySupplier = new Map<string, { supplierId: string; name: string; balance: number; overdue: number; invoices: number; nextDue: string | null }>();
    let total = 0, overdue = 0, dueSoon = 0;
    for (const inv of open) {
      const balance = round2(this.net(inv) - num(inv.paid));
      const a = aging(inv.dueDate, today);
      total += balance;
      if (a === 'VENCIDA') overdue += balance;
      if (a === 'VENCE_PRONTO') dueSoon += balance;
      const s = bySupplier.get(inv.supplierId) || { supplierId: inv.supplierId, name: names.get(inv.supplierId) || '—', balance: 0, overdue: 0, invoices: 0, nextDue: null };
      s.balance = round2(s.balance + balance);
      if (a === 'VENCIDA') s.overdue = round2(s.overdue + balance);
      s.invoices++;
      if (!s.nextDue || inv.dueDate < s.nextDue) s.nextDue = inv.dueDate;
      bySupplier.set(inv.supplierId, s);
    }
    return {
      today,
      total: round2(total),
      overdue: round2(overdue),
      dueSoon: round2(dueSoon),
      invoices: open.length,
      bySupplier: [...bySupplier.values()].sort((a, b) => b.overdue - a.overdue || b.balance - a.balance),
    };
  }

  async detail(tenantId: string, id: string) {
    const inv = await this.find(tenantId, id);
    const supplier = await this.suppliers.findOne({ where: { strId: inv.supplierId, strTenantId: tenantId } });
    const lines = await this.dataSource.getRepository(PurchaseRecord).find({
      where: { strTenantId: tenantId, strInvoiceId: inv.id }, relations: ['material'], order: { dtmCreationDate: 'ASC' },
    });
    const pays = await this.payments.find({ where: { tenantId, invoiceId: inv.id }, order: { createdAt: 'ASC' } });
    return {
      ...this.plain(inv, supplier?.strName),
      supplier: supplier ? { id: supplier.strId, code: supplier.strCode, name: supplier.strName, documentNumber: supplier.strDocumentNumber, phone: supplier.strContactPhone } : null,
      lines: lines.map((l) => ({
        id: l.strId,
        materialId: l.strMaterialId,
        materialName: l.material?.strName || '—',
        unit: l.material?.strUnitMeasure || null,
        quantity: num(l.fltQuantity),
        unitPrice: num(l.fltUnitPrice),
        subtotal: round2(num(l.fltQuantity) * num(l.fltUnitPrice)),
        expirationDate: l.dtmExpirationDate || null,
        voided: !!l.bolVoided,
      })),
      payments: pays.map((p) => this.plainPayment(p)),
    };
  }

  // ───────────────────────── Abonar ─────────────────────────

  async pay(tenantId: string, actor: CashActor, id: string, dto: SupplierPaymentDto) {
    const inv = await this.find(tenantId, id);
    if (inv.status === 'ANULADA') throw new BadRequestException('La factura está anulada.');
    const amount = round2(dto.amount);
    const err = paymentError(amount, this.net(inv) - num(inv.paid));
    if (err) throw new BadRequestException(err);
    const resolved = await this.cash.resolvePayment(tenantId, dto.method, dto.paymentMethodId, dto.reference);
    const supplier = await this.suppliers.findOne({ where: { strId: inv.supplierId, strTenantId: tenantId } });

    // En efectivo y desde la caja: primero el gasto (valida que alcance el efectivo del cajón)
    let cashMovementId: string | null = null;
    if (dto.fromCash) {
      if (resolved.kind !== 'EFECTIVO') throw new BadRequestException('Solo un pago en efectivo puede salir de la caja.');
      const sessionId = await this.cash.resolveSessionId(tenantId, actor.id);
      if (!sessionId) throw new BadRequestException('No tienes una caja abierta: ábrela o registra el pago sin sacarlo de la caja.');
      const mv = await this.cash.addMovement(tenantId, actor, sessionId, {
        type: 'GASTO',
        amount,
        reason: `Pago a proveedor ${supplier?.strName || ''} · ${inv.code} (fact. ${inv.supplierInvoiceNumber})`.slice(0, 200),
        person: supplier?.strName?.slice(0, 120),
      } as any);
      cashMovementId = mv.id;
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        await lockTenant(manager, tenantId, 'purchase-invoices');
        const fresh = await manager.findOne(PurchaseInvoice, { where: { id: inv.id, tenantId } });
        if (!fresh || fresh.status === 'ANULADA') throw new BadRequestException('La factura está anulada.');
        const again = paymentError(amount, this.net(fresh) - num(fresh.paid));
        if (again) throw new BadRequestException(again);
        const last = await manager.createQueryBuilder(SupplierPayment, 'p').where('p.tenantId = :tenantId', { tenantId })
          .orderBy('p.code', 'DESC').getOne();
        const payment = await manager.save(SupplierPayment, manager.create(SupplierPayment, {
          tenantId,
          code: nextCode('PP', last?.code),
          invoiceId: fresh.id,
          supplierId: fresh.supplierId,
          date: dto.date ? dayKey(dto.date) : todayCo(),
          amount,
          method: resolved.kind,
          paymentMethodId: resolved.methodId,
          methodName: resolved.methodName,
          reference: resolved.reference,
          cashMovementId,
          notes: dto.notes?.trim() || null,
          createdByEmail: actor.email,
        }));
        fresh.paid = round2(num(fresh.paid) + amount);
        fresh.status = invoiceStatus(this.net(fresh), fresh.paid);
        await manager.save(PurchaseInvoice, fresh);
        return { payment: this.plainPayment(payment), invoice: this.plain(fresh, supplier?.strName) };
      });
    } catch (e) {
      // El abono no quedó: se devuelve el gasto de la caja
      if (cashMovementId) await this.dataSource.query('DELETE FROM manufacturing.cash_movements WHERE id = $1', [cashMovementId]).catch(() => undefined);
      throw e;
    }
  }

  // ───────────────────────── Anular ─────────────────────────

  /**
   * Anula la compra completa: devuelve el stock y el costo promedio de cada
   * material y deja la salida en el Kardex. No se puede si ya tiene abonos o si
   * algún material ya no tiene el stock que entró.
   */
  async void(tenantId: string, actor: CashActor, id: string, dto: VoidPurchaseInvoiceDto) {
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Escribe por qué anulas la compra.');
    return this.dataSource.transaction(async (manager) => {
      await lockTenant(manager, tenantId, 'purchase-invoices');
      const inv = await manager.findOne(PurchaseInvoice, { where: { id, tenantId } });
      if (!inv) throw new NotFoundException('Factura de compra no encontrada');
      if (inv.status === 'ANULADA') throw new BadRequestException('La factura ya está anulada.');
      if (num(inv.paid) > 0.005) {
        throw new BadRequestException(`La factura tiene abonos por ${money(inv.paid)}: no se puede anular.`);
      }
      const lines = await manager.find(PurchaseRecord, { where: { strTenantId: tenantId, strInvoiceId: inv.id, bolVoided: false } });
      const ids = [...new Set(lines.map((l) => l.strMaterialId))];
      const materials = ids.length
        ? await manager.find(Material, { where: { strId: In(ids), strTenantId: tenantId }, lock: { mode: 'pessimistic_write' } })
        : [];
      const byId = new Map(materials.map((m) => [m.strId, m]));
      const short: string[] = [];
      const today = todayCo();
      for (const l of lines) {
        const m = byId.get(l.strMaterialId);
        if (!m) continue;
        try {
          const next = reverseEntry(num(m.ingQuantity), num(m.fltPrice), num(l.fltQuantity), num(l.fltUnitPrice));
          m.ingQuantity = next.stock;
          m.fltPrice = next.avgCost;
        } catch {
          short.push(`${m.strName} (hay ${num(m.ingQuantity)}, entraron ${num(l.fltQuantity)})`);
          continue;
        }
        await manager.save(InventoryMovement, manager.create(InventoryMovement, {
          strTenantId: tenantId,
          strMaterialId: m.strId,
          strType: 'OUT',
          strReason: 'PURCHASE_VOID',
          fltQuantity: num(l.fltQuantity),
          fltUnitPrice: num(l.fltUnitPrice),
          strReferenceId: inv.id,
          strNotes: `Anulación ${inv.code} (fact. ${inv.supplierInvoiceNumber}): ${reason}`.slice(0, 255),
          dtmDate: today as any,
        }));
        l.bolVoided = true;
        l.dtmExpirationDate = null as any;
      }
      if (short.length) {
        throw new BadRequestException(`No hay stock suficiente para devolver: ${short.join('; ')}.`);
      }
      await manager.save(PurchaseRecord, lines);
      await manager.save(Material, materials);
      inv.status = 'ANULADA';
      inv.voidedAt = new Date();
      inv.voidedByEmail = actor.email;
      inv.voidReason = reason;
      await manager.save(PurchaseInvoice, inv);
      const supplier = await manager.findOne(Supplier, { where: { strId: inv.supplierId, strTenantId: tenantId } });
      return this.plain(inv, supplier?.strName);
    });
  }

  // ───────────────────────── Apoyo ─────────────────────────

  private async find(tenantId: string, id: string) {
    if (!UUID.test(id || '')) throw new NotFoundException('Factura de compra no encontrada');
    const inv = await this.invoices.findOne({ where: { id, tenantId } });
    if (!inv) throw new NotFoundException('Factura de compra no encontrada');
    return inv;
  }

  private async supplierNames(tenantId: string, ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map<string, string>();
    const rows = await this.suppliers.find({ where: { strId: In(uniq), strTenantId: tenantId } });
    return new Map(rows.map((s) => [s.strId, s.strName]));
  }

  /** Lo que se le paga al proveedor: el total menos las retenciones. */
  private net(i: PurchaseInvoice): number {
    return round2(num(i.total) - num(i.withheldTotal));
  }

  private plain(i: PurchaseInvoice, supplierName?: string | null) {
    const total = num(i.total), paid = num(i.paid), net = this.net(i);
    const open = i.status === 'PENDIENTE' || i.status === 'PARCIAL';
    const today = todayCo();
    return {
      id: i.id,
      code: i.code,
      supplierId: i.supplierId,
      supplierName: supplierName || null,
      supplierInvoiceNumber: i.supplierInvoiceNumber,
      date: dayKey(i.date),
      paymentTermDays: i.paymentTermDays,
      dueDate: dayKey(i.dueDate),
      subtotal: num(i.subtotal),
      discount: num(i.discount),
      tax: num(i.tax),
      charges: num(i.charges),
      total,
      withholdings: i.withholdings || [],
      withheldTotal: num(i.withheldTotal),
      /** A pagar al proveedor (total − retenciones). */
      netTotal: net,
      supportDocCode: i.supportDocCode,
      paid,
      balance: open ? round2(net - paid) : 0,
      status: i.status,
      aging: open ? aging(i.dueDate, today) : null,
      daysToDue: open ? daysToDue(i.dueDate, today) : null,
      notes: i.notes,
      createdByEmail: i.createdByEmail,
      createdAt: i.createdAt,
      voidedAt: i.voidedAt,
      voidedByEmail: i.voidedByEmail,
      voidReason: i.voidReason,
    };
  }

  private plainPayment(p: SupplierPayment) {
    return {
      id: p.id,
      code: p.code,
      date: dayKey(p.date),
      amount: num(p.amount),
      method: p.method,
      methodName: p.methodName,
      reference: p.reference,
      fromCash: !!p.cashMovementId,
      notes: p.notes,
      createdByEmail: p.createdByEmail,
      createdAt: p.createdAt,
    };
  }
}
