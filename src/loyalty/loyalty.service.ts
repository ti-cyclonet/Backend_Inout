import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { LoyaltySetting } from './entities/loyalty-setting.entity';
import { LoyaltyAccount } from './entities/loyalty-account.entity';
import { LoyaltyMovement, LoyaltyMovementType } from './entities/loyalty-movement.entity';
import {
  LoyaltyRules, cashbackPercent, expiresAt, isExpired, loyaltyRules, loyaltySettingsError, maxRedeemable, pointsEarned, pointsValue, redemptionError, reverseEarnPoints,
} from './loyalty-rules';

export interface SaleLoyalty { earned: number; redeemed: number; value: number; balance: number }

const DAY = 86_400_000;

@Injectable()
export class LoyaltyService {
  constructor(
    @InjectRepository(LoyaltySetting) private settingRepo: Repository<LoyaltySetting>,
    @InjectRepository(LoyaltyAccount) private accountRepo: Repository<LoyaltyAccount>,
    @InjectRepository(LoyaltyMovement) private movementRepo: Repository<LoyaltyMovement>,
    private dataSource: DataSource,
  ) {}

  // ───────────── Configuración ─────────────

  async rules(tenantId: string, manager?: EntityManager): Promise<LoyaltyRules> {
    const repo = manager ? manager.getRepository(LoyaltySetting) : this.settingRepo;
    return loyaltyRules(await repo.findOne({ where: { tenantId } }));
  }

  async getSettings(tenantId: string) {
    const r = await this.rules(tenantId);
    return { ...r, cashbackPercent: cashbackPercent(r) };
  }

  async saveSettings(tenantId: string, dto: Partial<LoyaltyRules>, actor?: string | null) {
    const err = loyaltySettingsError(dto);
    if (err) throw new BadRequestException(err);
    let row = await this.settingRepo.findOne({ where: { tenantId } });
    if (!row) row = this.settingRepo.create({ tenantId });
    for (const k of ['enabled', 'pesosPerPoint', 'pointsPerPurchase', 'pointValue', 'minRedeem', 'expiryMonths'] as const) {
      if (dto[k] !== undefined) (row as any)[k] = dto[k];
    }
    row.updatedBy = actor ? String(actor).slice(0, 150) : null;
    await this.settingRepo.save(row);
    return this.getSettings(tenantId);
  }

  // ───────────── Saldo ─────────────

  private async lockAccount(manager: EntityManager, tenantId: string, customerId: string, customerName?: string | null, create = false): Promise<LoyaltyAccount | null> {
    const repo = manager.getRepository(LoyaltyAccount);
    let acc = await repo.findOne({ where: { tenantId, customerId }, lock: { mode: 'pessimistic_write' } });
    if (!acc && create) {
      await repo.createQueryBuilder().insert().into(LoyaltyAccount)
        .values({ tenantId, customerId, customerName: customerName?.slice(0, 200) || null, balance: 0, earnedTotal: 0, redeemedTotal: 0 })
        .orIgnore().execute();
      acc = await repo.findOne({ where: { tenantId, customerId }, lock: { mode: 'pessimistic_write' } });
    }
    if (acc && customerName && acc.customerName !== customerName) acc.customerName = customerName.slice(0, 200);
    return acc;
  }

  private async move(manager: EntityManager, acc: LoyaltyAccount, type: LoyaltyMovementType, points: number, extra: Partial<LoyaltyMovement> = {}) {
    acc.balance = acc.balance + points;
    if (type === 'EARN') acc.earnedTotal += points;
    if (type === 'REVERSE_EARN') acc.earnedTotal += points; // points < 0
    if (type === 'REDEEM') acc.redeemedTotal += -points;
    if (type === 'REFUND_REDEEM') acc.redeemedTotal -= points;
    await manager.save(LoyaltyMovement, manager.create(LoyaltyMovement, {
      tenantId: acc.tenantId, customerId: acc.customerId, type, points, balanceAfter: acc.balance,
      value: 0, saleId: null, documentCode: null, notes: null, createdBy: null, ...extra,
    }));
  }

  /** Vence el saldo si el cliente lleva más del plazo sin comprar. */
  private async expireIfDue(manager: EntityManager, acc: LoyaltyAccount, r: LoyaltyRules, now = new Date()) {
    if (acc.balance > 0 && isExpired(acc.lastActivityAt, r, now)) {
      await this.move(manager, acc, 'EXPIRE', -acc.balance, { notes: `Sin compras en ${r.expiryMonths} meses` });
    }
  }

  // ───────────── En la venta (dentro de su transacción) ─────────────

  /** Valida la redención con el saldo bloqueado. Devuelve los puntos y su valor. */
  async prepareRedemption(manager: EntityManager, tenantId: string, customerId: string | null | undefined, points: number, total: number) {
    if (!customerId) throw new BadRequestException('Para redimir puntos elige el cliente.');
    const r = await this.rules(tenantId, manager);
    const acc = await this.lockAccount(manager, tenantId, customerId);
    if (acc) await this.expireIfDue(manager, acc, r);
    if (acc) await manager.save(acc);
    const err = redemptionError(points, acc?.balance || 0, total, r);
    if (err) throw new BadRequestException(err);
    return { points, value: pointsValue(points, r) };
  }

  /** Registra los puntos de una venta: los redimidos y los ganados. */
  async applySale(manager: EntityManager, tenantId: string, sale: { id: string; code: string; customerId?: string | null; customerName?: string | null; redeem?: { points: number; value: number } | null; earnBase: number; actor?: string | null }): Promise<SaleLoyalty | null> {
    if (!sale.customerId) return null;
    const r = await this.rules(tenantId, manager);
    const earned = pointsEarned(sale.earnBase, r);
    const redeemed = sale.redeem?.points || 0;
    if (!earned && !redeemed) return null;
    const name = (sale.customerName || '').split(' | ')[0].trim() || null;
    const acc = (await this.lockAccount(manager, tenantId, sale.customerId, name, true))!;
    await this.expireIfDue(manager, acc, r);
    const common = { saleId: sale.id, documentCode: sale.code?.slice(0, 50) || null, createdBy: sale.actor?.slice(0, 150) || null };
    if (redeemed) {
      if (acc.balance < redeemed) throw new BadRequestException(`El cliente tiene ${acc.balance} puntos; no alcanza para redimir ${redeemed}.`);
      await this.move(manager, acc, 'REDEEM', -redeemed, { ...common, value: sale.redeem!.value, notes: `Pago de la venta ${sale.code}` });
    }
    if (earned) await this.move(manager, acc, 'EARN', earned, { ...common, notes: `Compra ${sale.code}` });
    acc.lastActivityAt = new Date();
    await manager.save(acc);
    return { earned, redeemed, value: sale.redeem?.value || 0, balance: acc.balance };
  }

  /** Venta anulada: quita lo ganado (sin dejar el saldo negativo) y devuelve lo redimido. */
  async reverseSale(manager: EntityManager, tenantId: string, sale: { id: string; code: string; customerId?: string | null }, actor?: string | null) {
    if (!sale.customerId) return null;
    const movs = await manager.find(LoyaltyMovement, { where: { tenantId, saleId: sale.id } });
    const earned = movs.filter((m) => m.type === 'EARN').reduce((s, m) => s + m.points, 0);
    const redeemedMov = movs.filter((m) => m.type === 'REDEEM');
    const redeemed = -redeemedMov.reduce((s, m) => s + m.points, 0);
    const value = redeemedMov.reduce((s, m) => s + Number(m.value || 0), 0);
    if (movs.some((m) => m.type === 'REVERSE_EARN' || m.type === 'REFUND_REDEEM') || (!earned && !redeemed)) return null;
    const acc = await this.lockAccount(manager, tenantId, sale.customerId);
    if (!acc) return null;
    const common = { saleId: sale.id, documentCode: sale.code?.slice(0, 50) || null, createdBy: actor?.slice(0, 150) || null };
    if (redeemed) await this.move(manager, acc, 'REFUND_REDEEM', redeemed, { ...common, value, notes: `Venta ${sale.code} anulada` });
    const take = reverseEarnPoints(earned, acc.balance);
    if (take) await this.move(manager, acc, 'REVERSE_EARN', -take, { ...common, notes: `Venta ${sale.code} anulada` + (take < earned ? ` (ya había usado ${earned - take})` : '') });
    await manager.save(acc);
    return { reversed: take, refunded: redeemed, balance: acc.balance };
  }

  // ───────────── Consultas y ajustes ─────────────

  /** Saldo, vencimiento y movimientos de un cliente. */
  async customer(tenantId: string, customerId: string, limit = 50) {
    return this.dataSource.transaction(async (m) => {
      const r = await this.rules(tenantId, m);
      const acc = await this.lockAccount(m, tenantId, customerId);
      if (acc) { await this.expireIfDue(m, acc, r); await m.save(acc); }
      const movements = acc ? await m.find(LoyaltyMovement, { where: { tenantId, customerId }, order: { createdAt: 'DESC' }, take: Math.min(200, limit) }) : [];
      const balance = acc?.balance || 0;
      return {
        customerId, enabled: r.enabled, balance, value: pointsValue(balance, r),
        earnedTotal: acc?.earnedTotal || 0, redeemedTotal: acc?.redeemedTotal || 0,
        minRedeem: r.minRedeem, pointValue: r.pointValue, canRedeem: r.enabled && balance >= r.minRedeem,
        expiresAt: balance > 0 ? expiresAt(acc?.lastActivityAt, r) : null,
        movements: movements.map((x) => ({ id: x.id, type: x.type, points: x.points, value: Number(x.value) || 0, balanceAfter: x.balanceAfter, documentCode: x.documentCode, notes: x.notes, createdBy: x.createdBy, createdAt: x.createdAt })),
      };
    });
  }

  /** Saldos de varios clientes (para la venta y la lista). */
  async balances(tenantId: string, customerIds: string[]) {
    const ids = [...new Set(customerIds.filter(Boolean))].slice(0, 500);
    if (!ids.length) return {};
    const r = await this.rules(tenantId);
    const rows = await this.accountRepo.createQueryBuilder('a').where('a.tenantId = :tenantId AND a.customerId IN (:...ids)', { tenantId, ids }).getMany();
    const out: Record<string, { balance: number; value: number }> = {};
    for (const a of rows) {
      const bal = isExpired(a.lastActivityAt, r) ? 0 : a.balance;
      out[a.customerId] = { balance: bal, value: pointsValue(bal, r) };
    }
    return out;
  }

  async adjust(tenantId: string, customerId: string, points: number, reason: string, actor?: string | null, customerName?: string | null) {
    const why = String(reason || '').trim();
    if (!why) throw new BadRequestException('Escribe el motivo del ajuste.');
    if (!Number.isInteger(points) || points === 0) throw new BadRequestException('El ajuste debe ser un número entero distinto de cero.');
    return this.dataSource.transaction(async (m) => {
      const id = String(customerId || '').trim();
      if (!id || id.length > 64) throw new BadRequestException('Cliente no válido.');
      const name = String(customerName || '').trim().slice(0, 200) || null;
      const r = await this.rules(tenantId, m);
      const acc = (await this.lockAccount(m, tenantId, id, name, true))!;
      await this.expireIfDue(m, acc, r);
      if (acc.balance + points < 0) throw new BadRequestException(`El cliente tiene ${acc.balance} puntos; no se le pueden quitar ${-points}.`);
      await this.move(m, acc, 'ADJUST', points, { notes: why.slice(0, 300), createdBy: actor?.slice(0, 150) || null });
      if (points > 0) acc.lastActivityAt = new Date();
      await m.save(acc);
      return { balance: acc.balance, value: pointsValue(acc.balance, r) };
    });
  }

  /** Resumen del programa: saldos pendientes, mejores clientes y lo que vence pronto. */
  async summary(tenantId: string) {
    const r = await this.rules(tenantId);
    const accounts = await this.accountRepo.createQueryBuilder('a').where('a.tenantId = :tenantId AND a.balance > 0', { tenantId }).getMany();
    const now = Date.now();
    const live = accounts.filter((a) => !isExpired(a.lastActivityAt, r));
    const soon = live.filter((a) => { const e = expiresAt(a.lastActivityAt, r); return !!e && e.getTime() - now <= 30 * DAY; });
    const points = live.reduce((s, a) => s + a.balance, 0);
    const monthStart = new Date(new Date(now - 5 * 3600e3).toISOString().slice(0, 8) + '01T05:00:00Z');
    const month = await this.movementRepo.createQueryBuilder('m')
      .select('m.type', 'type').addSelect('SUM(m.points)', 'points').addSelect('SUM(m.value)', 'value')
      .where('m.tenantId = :tenantId AND m.createdAt >= :from', { tenantId, from: monthStart })
      .groupBy('m.type').getRawMany();
    const sum = (t: string) => month.filter((x) => x.type === t).reduce((s, x) => s + Number(x.points || 0), 0);
    return {
      ...r, cashbackPercent: cashbackPercent(r),
      customers: live.length, points, value: pointsValue(points, r),
      expiringSoon: { customers: soon.length, points: soon.reduce((s, a) => s + a.balance, 0) },
      month: {
        earned: sum('EARN') + sum('REVERSE_EARN'),
        redeemed: -(sum('REDEEM') + sum('REFUND_REDEEM')),
        redeemedValue: month.filter((x) => x.type === 'REDEEM' || x.type === 'REFUND_REDEEM').reduce((s, x) => s + (x.type === 'REDEEM' ? 1 : -1) * Number(x.value || 0), 0),
      },
      top: live.sort((a, b) => b.balance - a.balance).slice(0, 10).map((a) => ({
        customerId: a.customerId, customerName: a.customerName || 'Cliente', balance: a.balance, value: pointsValue(a.balance, r), expiresAt: expiresAt(a.lastActivityAt, r),
      })),
    };
  }

  maxRedeemable(balance: number, total: number, r: LoyaltyRules) { return maxRedeemable(balance, total, r); }
}
