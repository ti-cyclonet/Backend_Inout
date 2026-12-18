import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Between, DataSource, EntityManager, FindOptionsWhere, Repository } from 'typeorm';
import { CashActor } from '../cash/cash.service';
import { todayCo } from '../credit/credit.service';
import { InventoryMovement } from '../inventory-movements/entities/inventory-movement.entity';
import { LotsService } from '../lots/lots.service';
import { nextCode, reverseEntry, weightedEntry } from '../payables/payables-rules';
import { CreateInventoryDocumentDto, CreateInventoryReasonDto, UpdateInventoryReasonDto } from './dto/inventory-documents.dto';
import { InventoryDocument, InventoryDocumentLine } from './entities/inventory-document.entity';
import { InventoryReason } from './entities/inventory-reason.entity';
import { DEFAULT_REASONS, DOC_PREFIX, DocType, ItemType, linesError, movementNote, reasonNameError } from './inventory-documents.rules';

const num = (v: unknown) => Number(v) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
const lockTenant = (manager: EntityManager, tenantId: string, what: string) =>
  manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${what}:${tenantId}`]);

/** Tabla y columnas de cada tipo de ítem (stock y costo promedio). */
const ITEM: Record<ItemType, { table: string; cost: string; unit: string; idField: 'strMaterialId' | 'strTransformedMaterialId' | 'strProductId'; label: string }> = {
  material: { table: 'manufacturing.materials', cost: 'fltPrice', unit: 'strUnitMeasure', idField: 'strMaterialId', label: 'Material' },
  composite: { table: 'manufacturing."materials-t"', cost: 'fltPrice', unit: 'strUnitMeasure', idField: 'strTransformedMaterialId', label: 'Material compuesto' },
  product: { table: 'manufacturing.products', cost: 'fltCost', unit: 'strMeasurementUnit', idField: 'strProductId', label: 'Producto' },
};

interface ItemRow { id: string; code: string | null; name: string; unit: string | null; stock: number; cost: number }

export interface DocumentFilter { type?: string; from?: string; to?: string; status?: string }

/** Entradas y salidas de inventario con documento, consecutivo y motivo. */
@Injectable()
export class InventoryDocumentsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(InventoryDocument) private readonly docs: Repository<InventoryDocument>,
    @InjectRepository(InventoryReason) private readonly reasons: Repository<InventoryReason>,
    private readonly lots: LotsService,
  ) {}

  // ───────────────────────── Motivos ─────────────────────────

  /** Motivos del negocio; la primera vez se crean los de arranque. */
  async listReasons(tenantId: string, includeInactive = false) {
    let rows = await this.reasons.find({ where: { tenantId }, order: { type: 'ASC', sortOrder: 'ASC', name: 'ASC' } });
    if (!rows.length) {
      await this.dataSource.transaction(async (m) => {
        await lockTenant(m, tenantId, 'inventory-reasons');
        if (await m.count(InventoryReason, { where: { tenantId } })) return;
        await m.save(InventoryReason, DEFAULT_REASONS.map((r, i) => m.create(InventoryReason, { tenantId, ...r, sortOrder: i })));
      });
      rows = await this.reasons.find({ where: { tenantId }, order: { type: 'ASC', sortOrder: 'ASC', name: 'ASC' } });
    }
    return includeInactive ? rows : rows.filter((r) => r.active);
  }

  async createReason(tenantId: string, dto: CreateInventoryReasonDto) {
    const name = String(dto.name || '').trim();
    const err = reasonNameError(name);
    if (err) throw new BadRequestException(err);
    const all = await this.listReasons(tenantId, true);
    if (all.some((r) => r.type === dto.type && r.name.toLowerCase() === name.toLowerCase())) throw new BadRequestException('Ya existe un motivo con ese nombre.');
    const sortOrder = Math.max(0, ...all.map((r) => r.sortOrder)) + 1;
    return this.reasons.save(this.reasons.create({ tenantId, type: dto.type, name, kind: 'GENERAL', active: true, sortOrder }));
  }

  async updateReason(tenantId: string, id: string, dto: UpdateInventoryReasonDto) {
    const r = await this.reasons.findOne({ where: { id, tenantId } });
    if (!r) throw new NotFoundException('Motivo no encontrado');
    if (dto.name !== undefined) {
      const name = String(dto.name).trim();
      const err = reasonNameError(name);
      if (err) throw new BadRequestException(err);
      const dup = await this.reasons.find({ where: { tenantId, type: r.type } });
      if (dup.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new BadRequestException('Ya existe un motivo con ese nombre.');
      r.name = name;
    }
    if (dto.active !== undefined) r.active = !!dto.active;
    return this.reasons.save(r);
  }

  // ───────────────────────── Documentos ─────────────────────────

  async list(tenantId: string, f: DocumentFilter = {}) {
    const where: FindOptionsWhere<InventoryDocument> = { tenantId };
    if (f.type === 'IN' || f.type === 'OUT') where.type = f.type;
    if (f.status === 'ACTIVE' || f.status === 'VOIDED') where.status = f.status;
    if (f.from || f.to) where.date = Between(f.from || '2000-01-01', f.to || '2999-12-31');
    const rows = await this.docs.find({ where, order: { createdAt: 'DESC' }, take: 300 });
    return rows.map((d) => ({ ...this.view(d), lines: undefined, items: d.lines.length }));
  }

  async detail(tenantId: string, id: string) {
    const d = await this.docs.findOne({ where: { id, tenantId } });
    if (!d) throw new NotFoundException('Documento no encontrado');
    return this.view(d);
  }

  private view(d: InventoryDocument) {
    return { ...d, total: num(d.total) };
  }

  private async item(manager: EntityManager, tenantId: string, type: ItemType, id: string): Promise<ItemRow> {
    const t = ITEM[type];
    const rows = await manager.query(
      `SELECT "strId" AS id, "strCode" AS code, "strName" AS name, "${t.unit}" AS unit, "ingQuantity" AS stock, "${t.cost}" AS cost
         FROM ${t.table} WHERE "strId" = $1 AND "strTenantId" = $2 FOR UPDATE`,
      [id, tenantId],
    );
    if (!rows.length) throw new BadRequestException(`${t.label} no encontrado.`);
    const r = rows[0];
    return { id: r.id, code: r.code || null, name: r.name, unit: r.unit || null, stock: num(r.stock), cost: num(r.cost) };
  }

  private async setItem(manager: EntityManager, type: ItemType, id: string, stock: number, cost: number) {
    const t = ITEM[type];
    await manager.query(`UPDATE ${t.table} SET "ingQuantity" = $1, "${t.cost}" = $2 WHERE "strId" = $3`, [r2(stock), r2(cost), id]);
  }

  /**
   * Registra el documento: mueve el stock de cada línea, deja su movimiento en
   * el Kardex y, en salidas de materiales con lotes, descuenta de los lotes
   * (la baja por vencimiento sale de un lote vencido).
   */
  async create(tenantId: string, actor: CashActor, dto: CreateInventoryDocumentDto, opts: { lotsOn: boolean }) {
    const type = dto.type as DocType;
    const err = linesError(type, dto.lines);
    if (err) throw new BadRequestException(err);
    const reason = await this.reasons.findOne({ where: { id: dto.reasonId, tenantId } });
    if (!reason || !reason.active) throw new BadRequestException('Elige un motivo activo.');
    if (reason.type !== type) throw new BadRequestException(`El motivo «${reason.name}» no es de ${type === 'IN' ? 'entrada' : 'salida'}.`);
    const today = todayCo();
    const date = (dto.date || today).slice(0, 10);
    if (date > today) throw new BadRequestException('La fecha no puede ser futura.');
    const expiry = type === 'OUT' && reason.kind === 'EXPIRY';
    const notes = (dto.notes || '').trim().slice(0, 500) || null;

    return this.dataSource.transaction(async (manager) => {
      await lockTenant(manager, tenantId, 'inventory-documents');
      const prefix = DOC_PREFIX[type];
      const last = await manager.createQueryBuilder(InventoryDocument, 'd')
        .where('d.tenantId = :tenantId AND d.type = :type', { tenantId, type })
        .orderBy('d.createdAt', 'DESC').addOrderBy('d.code', 'DESC').getOne();
      const code = nextCode(prefix, last?.code);
      const id = randomUUID();
      const lines: InventoryDocumentLine[] = [];
      const movements: Partial<InventoryMovement>[] = [];

      for (const l of dto.lines) {
        const it = await this.item(manager, tenantId, l.itemType, l.itemId);
        const qty = num(l.quantity);
        let lotsOut: InventoryDocumentLine['lots'];
        let unitCost: number;
        let after: number;
        if (type === 'OUT') {
          if (it.stock + 0.0001 < qty) throw new BadRequestException(`${it.name}: hay ${it.stock} y quieres sacar ${qty}.`);
          unitCost = it.cost;
          after = r2(it.stock - qty);
          if (l.itemType === 'material' && opts.lotsOn) {
            let preferred = l.lotId || null;
            if (expiry) {
              const lot = await this.lots.expiredLot(manager, tenantId, it.id, it.stock, l.lotId);
              if (!lot) throw new BadRequestException(l.lotId ? `${it.name}: el lote elegido no está vencido o ya no tiene unidades.` : `${it.name}: no tiene lotes vencidos.`);
              if (lot.remaining + 0.0001 < qty) throw new BadRequestException(`${it.name}: el lote ${lot.code || 'vencido'} tiene ${lot.remaining}; saca máximo eso o agrega otra línea.`);
              preferred = lot.id;
            }
            const picks = await this.lots.allocate(
              manager, tenantId,
              { materialId: it.id, materialName: it.name, quantity: qty, onHand: it.stock, preferredLotId: preferred },
              { type: 'ADJUST', id, code, customerName: `${reason.name} (${code})`, date },
              { allowExpired: true },
            );
            lotsOut = picks.map((p) => ({ lotId: p.lotId, code: p.code, expiration: p.expiration, quantity: p.quantity }));
          }
          await this.setItem(manager, l.itemType, it.id, after, it.cost);
        } else {
          unitCost = l.unitCost === undefined || l.unitCost === null ? it.cost : num(l.unitCost);
          const w = weightedEntry(it.stock, it.cost, qty, unitCost);
          after = r2(w.stock);
          await this.setItem(manager, l.itemType, it.id, w.stock, w.avgCost);
        }
        const line: InventoryDocumentLine = {
          itemType: l.itemType, itemId: it.id, code: it.code, name: it.name, unit: it.unit,
          quantity: qty, unitCost: r2(unitCost), total: r2(qty * unitCost),
          stockBefore: it.stock, stockAfter: after,
          ...(lotsOut ? { lots: lotsOut } : {}),
        };
        lines.push(line);
        movements.push({
          strTenantId: tenantId,
          [ITEM[l.itemType].idField]: it.id,
          strType: type,
          strReason: 'ADJUSTMENT',
          fltQuantity: qty,
          fltUnitPrice: r2(unitCost),
          strReferenceId: id,
          strNotes: movementNote(code, reason.name, LotsService.notes(lotsOut as any), notes),
          dtmDate: date as any,
        });
      }

      await manager.save(InventoryMovement, movements.map((m) => manager.create(InventoryMovement, m)));
      const doc = manager.create(InventoryDocument, {
        id, tenantId, code, type, reasonId: reason.id, reasonName: reason.name, reasonKind: reason.kind,
        date, notes, lines, total: r2(lines.reduce((s, x) => s + x.total, 0)), status: 'ACTIVE',
        createdBy: actor.email || actor.id || null,
      });
      return this.view(await manager.save(InventoryDocument, doc));
    });
  }

  /** Anula el documento completo: el stock y los lotes vuelven a como estaban. */
  async void(tenantId: string, actor: CashActor, id: string, reasonText: string) {
    const why = String(reasonText || '').trim();
    if (why.length < 3) throw new BadRequestException('Escribe por qué se anula.');
    return this.dataSource.transaction(async (manager) => {
      await lockTenant(manager, tenantId, 'inventory-documents');
      const doc = await manager.findOne(InventoryDocument, { where: { id, tenantId }, lock: { mode: 'pessimistic_write' } });
      if (!doc) throw new NotFoundException('Documento no encontrado');
      if (doc.status === 'VOIDED') throw new BadRequestException('Este documento ya está anulado.');
      const back: DocType = doc.type === 'IN' ? 'OUT' : 'IN';
      const movements: Partial<InventoryMovement>[] = [];
      for (const l of doc.lines) {
        const it = await this.item(manager, tenantId, l.itemType, l.itemId);
        if (doc.type === 'IN') {
          let r: { stock: number; avgCost: number };
          try { r = reverseEntry(it.stock, it.cost, l.quantity, l.unitCost); } catch {
            throw new BadRequestException(`${it.name}: ya no hay ${l.quantity} en inventario para devolver esta entrada.`);
          }
          await this.setItem(manager, l.itemType, it.id, r.stock, r.avgCost);
        } else {
          const w = weightedEntry(it.stock, it.cost, l.quantity, l.unitCost);
          await this.setItem(manager, l.itemType, it.id, w.stock, w.avgCost);
        }
        movements.push({
          strTenantId: tenantId,
          [ITEM[l.itemType].idField]: it.id,
          strType: back,
          strReason: 'ADJUSTMENT',
          fltQuantity: l.quantity,
          fltUnitPrice: l.unitCost,
          strReferenceId: doc.id,
          strNotes: movementNote(`Anulación ${doc.code}`, doc.reasonName, '', why),
          dtmDate: todayCo() as any,
        });
      }
      if (doc.type === 'OUT') await this.lots.reverse(manager, tenantId, 'ADJUST', doc.id);
      await manager.save(InventoryMovement, movements.map((m) => manager.create(InventoryMovement, m)));
      doc.status = 'VOIDED';
      doc.voidReason = why.slice(0, 255);
      doc.voidedBy = actor.email || actor.id || null;
      doc.voidedAt = new Date();
      return this.view(await manager.save(InventoryDocument, doc));
    });
  }
}
