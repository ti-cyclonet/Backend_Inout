import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, DataSource, EntityManager, Repository } from 'typeorm';
import { PaymentMethodConfig } from './entities/payment-method.entity';
import { CashSession } from './entities/cash-session.entity';
import { CashMovement } from './entities/cash-movement.entity';
import { CashCut } from './entities/cash-cut.entity';
import { Sale } from '../sales/entities/sale.entity';
import { OrderPayment } from '../orders/entities/order-payment.entity';
import { ReceivablePayment } from '../credit/entities/receivable-payment.entity';
import {
  cashAvailable, defaultPaymentMethods, METHOD_KIND_LABELS, methodError, nextCode, round2, SessionSummary, summarizeSession,
} from './cash-rules';
import { CashCutDto, CashMovementDto, CreatePaymentMethodDto, OpenCashDto, UpdatePaymentMethodDto } from './dto/cash.dto';

export interface CashActor { id: string | null; email: string | null; role?: string | null }

/** Medio de pago ya validado para un cobro. */
export interface ResolvedPayment { kind: string; methodId: string | null; methodName: string | null; reference: string | null }

const lockTenant = (manager: EntityManager, tenantId: string, what: string) =>
  manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${what}:${tenantId}`]);

@Injectable()
export class CashService {
  constructor(
    @InjectRepository(PaymentMethodConfig) private methodRepo: Repository<PaymentMethodConfig>,
    @InjectRepository(CashSession) private sessionRepo: Repository<CashSession>,
    @InjectRepository(CashMovement) private movementRepo: Repository<CashMovement>,
    @InjectRepository(CashCut) private cutRepo: Repository<CashCut>,
    private dataSource: DataSource,
  ) {}

  // ───────────────────────── Medios de pago ─────────────────────────

  /** Medios del negocio; la primera vez se crean los de siempre (efectivo, transferencia…). */
  async listMethods(tenantId: string): Promise<PaymentMethodConfig[]> {
    let rows = await this.methodRepo.find({ where: { tenantId }, order: { sortOrder: 'ASC', createdAt: 'ASC' } });
    if (!rows.length) {
      await this.dataSource.transaction(async (manager) => {
        await lockTenant(manager, tenantId, 'payment-methods');
        if (await manager.count(PaymentMethodConfig, { where: { tenantId } })) return;
        await manager.save(PaymentMethodConfig, defaultPaymentMethods().map((m) => manager.create(PaymentMethodConfig, { ...m, tenantId })));
      });
      rows = await this.methodRepo.find({ where: { tenantId }, order: { sortOrder: 'ASC', createdAt: 'ASC' } });
    }
    return rows.map((r) => ({ ...r, commissionPercent: Number(r.commissionPercent) || 0 }));
  }

  async createMethod(tenantId: string, dto: CreatePaymentMethodDto) {
    const rows = await this.listMethods(tenantId);
    const err = methodError(dto, rows.map((r) => r.name));
    if (err) throw new BadRequestException(err);
    const sortOrder = rows.reduce((m, r) => Math.max(m, r.sortOrder), 0) + 1;
    return this.methodRepo.save(this.methodRepo.create({
      tenantId,
      name: dto.name.trim(),
      kind: dto.kind,
      requiresReference: !!dto.requiresReference,
      commissionPercent: round2(dto.commissionPercent || 0),
      sortOrder,
      active: true,
    }));
  }

  async updateMethod(tenantId: string, id: string, dto: UpdatePaymentMethodDto) {
    const rows = await this.listMethods(tenantId);
    const m = rows.find((r) => r.id === id);
    if (!m) throw new NotFoundException('Medio de pago no encontrado');
    const err = methodError(dto, rows.filter((r) => r.id !== id).map((r) => r.name));
    if (err) throw new BadRequestException(err);
    if (dto.active === false && m.active) {
      const othersActive = rows.filter((r) => r.id !== id && r.active);
      if (!othersActive.length) throw new BadRequestException('Debe quedar al menos un medio de pago activo.');
      if (m.kind === 'EFECTIVO' && !othersActive.some((r) => r.kind === 'EFECTIVO')) {
        throw new BadRequestException('Debe quedar al menos un medio de efectivo activo: la caja lo necesita para el vuelto y la base.');
      }
    }
    if (dto.kind && dto.kind !== m.kind && m.kind === 'EFECTIVO' && !rows.some((r) => r.id !== id && r.active && r.kind === 'EFECTIVO')) {
      throw new BadRequestException('Es el único medio de efectivo: crea otro antes de cambiarle el tipo.');
    }
    const patch: Partial<PaymentMethodConfig> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.kind !== undefined) patch.kind = dto.kind;
    if (dto.active !== undefined) patch.active = dto.active;
    if (dto.requiresReference !== undefined) patch.requiresReference = dto.requiresReference;
    if (dto.commissionPercent !== undefined) patch.commissionPercent = round2(dto.commissionPercent);
    if (dto.sortOrder !== undefined) patch.sortOrder = dto.sortOrder;
    await this.methodRepo.update({ id, tenantId }, patch);
    return { ...m, ...patch };
  }

  /**
   * Valida el medio de un cobro. Sin `methodId` vale el tipo base (como antes).
   * Con `methodId`: debe ser del negocio, estar activo y, si lo pide, llevar
   * el número de aprobación. Devuelve el tipo base del medio.
   */
  async resolvePayment(tenantId: string, kind: string | null | undefined, methodId?: string | null, reference?: string | null, manager?: EntityManager): Promise<ResolvedPayment> {
    const ref = String(reference ?? '').trim() || null;
    if (!methodId) return { kind: String(kind || 'EFECTIVO').toUpperCase(), methodId: null, methodName: null, reference: ref };
    const repo = manager ? manager.getRepository(PaymentMethodConfig) : this.methodRepo;
    const m = await repo.findOne({ where: { id: methodId, tenantId } });
    if (!m) throw new BadRequestException('Medio de pago no válido.');
    if (!m.active) throw new BadRequestException(`El medio de pago «${m.name}» está desactivado.`);
    if (m.requiresReference && !ref) throw new BadRequestException(`«${m.name}» pide el número de aprobación o referencia.`);
    return { kind: m.kind, methodId: m.id, methodName: m.name, reference: ref };
  }

  // ───────────────────────── Caja ─────────────────────────

  /**
   * Caja en la que queda un cobro que registra este usuario: la que él abrió;
   * si no tiene y en el negocio hay una sola abierta, esa (el dueño abre y el
   * equipo vende). Sin caja abierta, el cobro no queda en ningún cierre.
   */
  async resolveSessionId(tenantId: string, userId: string | null | undefined, manager?: EntityManager): Promise<string | null> {
    const repo = manager ? manager.getRepository(CashSession) : this.sessionRepo;
    if (userId) {
      const own = await repo.findOne({ where: { tenantId, status: 'OPEN', openedByUserId: userId } });
      if (own) return own.id;
    }
    const open = await repo.find({ where: { tenantId, status: 'OPEN' }, take: 2 });
    return open.length === 1 ? open[0].id : null;
  }

  /** La caja del usuario (o la única abierta) y las demás abiertas del negocio. */
  async current(tenantId: string, actor: CashActor) {
    const open = await this.sessionRepo.find({ where: { tenantId, status: 'OPEN' }, order: { openedAt: 'ASC' } });
    const mineId = await this.resolveSessionId(tenantId, actor.id);
    const mine = open.find((s) => s.id === mineId) || null;
    return {
      session: mine ? await this.detail(tenantId, mine.id) : null,
      ownsSession: !!mine && mine.openedByUserId === actor.id,
      open: open.map((s) => this.plain(s)),
    };
  }

  async open(tenantId: string, actor: CashActor, dto: OpenCashDto) {
    const registerName = (dto.registerName || '').trim() || 'Caja principal';
    return this.dataSource.transaction(async (manager) => {
      await lockTenant(manager, tenantId, 'cash');
      const open = await manager.find(CashSession, { where: { tenantId, status: 'OPEN' } });
      const own = open.find((s) => actor.id && s.openedByUserId === actor.id);
      if (own) throw new BadRequestException(`Ya tienes abierta la caja ${own.code} (${own.registerName}). Ciérrala antes de abrir otra.`);
      const same = open.find((s) => s.registerName.toLowerCase() === registerName.toLowerCase());
      if (same) throw new BadRequestException(`«${registerName}» ya está abierta por ${same.openedByEmail || 'otro usuario'}. Usa otro nombre de caja.`);
      const last = await manager.createQueryBuilder(CashSession, 's').where('s.tenantId = :tenantId', { tenantId })
        .orderBy('s.code', 'DESC').getOne();
      const s = await manager.save(CashSession, manager.create(CashSession, {
        tenantId,
        code: nextCode('CJ', last?.code),
        registerName,
        status: 'OPEN',
        openingCash: round2(dto.openingCash),
        openedByUserId: actor.id,
        openedByEmail: actor.email,
      }));
      return this.plain(s);
    });
  }

  /** Retiro, gasto o ingreso de efectivo en una caja abierta. */
  async addMovement(tenantId: string, actor: CashActor, sessionId: string, dto: CashMovementDto) {
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Escribe el motivo.');
    return this.dataSource.transaction(async (manager) => {
      await lockTenant(manager, tenantId, 'cash');
      const s = await this.openSessionFor(manager, tenantId, sessionId, actor);
      const amount = round2(dto.amount);
      if (dto.type !== 'INGRESO') {
        const summary = await this.summarize(manager, s);
        const available = cashAvailable(summary);
        if (amount > available + 0.005) {
          throw new BadRequestException(`En la caja debería haber ${money(available)} en efectivo: no puedes sacar ${money(amount)}.`);
        }
      }
      const last = await manager.createQueryBuilder(CashMovement, 'm').where('m.tenantId = :tenantId', { tenantId })
        .orderBy('m.code', 'DESC').getOne();
      return manager.save(CashMovement, manager.create(CashMovement, {
        tenantId,
        sessionId: s.id,
        code: nextCode('RC', last?.code),
        type: dto.type,
        amount,
        reason,
        person: dto.person?.trim() || null,
        createdByEmail: actor.email,
      }));
    });
  }

  /** Corte X (parcial) o Z (cierre). En la Z el conteo es obligatorio. */
  async cut(tenantId: string, actor: CashActor, sessionId: string, kind: 'X' | 'Z', dto: CashCutDto) {
    if (kind === 'Z' && (dto.countedCash === undefined || dto.countedCash === null)) {
      throw new BadRequestException('Para cerrar la caja cuenta el efectivo del cajón (base incluida).');
    }
    return this.dataSource.transaction(async (manager) => {
      await lockTenant(manager, tenantId, 'cash');
      const s = await this.openSessionFor(manager, tenantId, sessionId, actor);
      const summary = await this.summarize(manager, s);
      const counted = dto.countedCash === undefined || dto.countedCash === null ? null : round2(dto.countedCash);
      const difference = counted === null ? null : round2(counted - summary.expectedCash);
      const number = (await manager.count(CashCut, { where: { tenantId, sessionId: s.id } })) + 1;
      const cut = await manager.save(CashCut, manager.create(CashCut, {
        tenantId,
        sessionId: s.id,
        kind,
        number,
        expectedCash: summary.expectedCash,
        countedCash: counted,
        difference,
        summary,
        createdByEmail: actor.email,
      }));
      if (kind === 'Z') {
        s.status = 'CLOSED';
        s.closedAt = new Date();
        s.closedByEmail = actor.email;
        s.expectedCash = summary.expectedCash;
        s.countedCash = counted;
        s.difference = difference;
        s.closingSummary = summary;
        s.notes = dto.notes?.trim() || null;
        await manager.save(CashSession, s);
      }
      return { cut: this.plainCut(cut), session: this.plain(s) };
    });
  }

  /** Caja con su resumen (en vivo si está abierta; el del cierre si no), movimientos y cortes. */
  async detail(tenantId: string, sessionId: string) {
    const s = await this.sessionRepo.findOne({ where: { id: sessionId, tenantId } });
    if (!s) throw new NotFoundException('Caja no encontrada');
    const summary: SessionSummary = s.status === 'OPEN' || !s.closingSummary ? await this.summarize(this.dataSource.manager, s) : s.closingSummary;
    const movements = await this.movementRepo.find({ where: { tenantId, sessionId }, order: { createdAt: 'ASC' } });
    const cuts = await this.cutRepo.find({ where: { tenantId, sessionId }, order: { number: 'ASC' } });
    return {
      ...this.plain(s),
      summary,
      movements: movements.map((m) => ({ ...m, amount: Number(m.amount) })),
      cuts: cuts.map((c) => this.plainCut(c)),
    };
  }

  /** Historial de cajas (por defecto, los últimos 31 días). */
  async list(tenantId: string, from?: string, to?: string) {
    const end = to ? new Date(`${to}T23:59:59.999-05:00`) : new Date();
    const start = from ? new Date(`${from}T00:00:00-05:00`) : new Date(end.getTime() - 31 * 86400000);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) throw new BadRequestException('Fechas no válidas.');
    const rows = await this.sessionRepo.find({ where: { tenantId, openedAt: Between(start, end) }, order: { openedAt: 'DESC' }, take: 500 });
    return rows.map((s) => ({
      ...this.plain(s),
      collected: s.closingSummary?.collected ?? null,
      salesCount: s.closingSummary?.sales?.count ?? null,
    }));
  }

  // ───────────────────────── Internos ─────────────────────────

  private async openSessionFor(manager: EntityManager, tenantId: string, sessionId: string, actor: CashActor): Promise<CashSession> {
    const s = await manager.findOne(CashSession, { where: { id: sessionId, tenantId }, lock: { mode: 'pessimistic_write' } });
    if (!s) throw new NotFoundException('Caja no encontrada');
    if (s.status !== 'OPEN') throw new BadRequestException(`La caja ${s.code} ya está cerrada.`);
    // Quien la abrió la maneja; el administrador también (ej. cerrar la que alguien dejó abierta)
    if (s.openedByUserId && s.openedByUserId !== actor.id && !['admin', 'adminInout'].includes(String(actor.role))) {
      const open = await manager.count(CashSession, { where: { tenantId, status: 'OPEN' } });
      // Con una sola caja abierta, el equipo vende en ella: también puede registrar en ella
      if (open > 1) throw new ForbiddenException(`La caja ${s.code} es de ${s.openedByEmail || 'otro usuario'}.`);
    }
    return s;
  }

  private async summarize(manager: EntityManager, s: CashSession): Promise<SessionSummary> {
    const [sales, creditPayments, orderPayments, movements, methods] = await Promise.all([
      manager.find(Sale, { where: { strTenantId: s.tenantId, strCashSessionId: s.id } }),
      manager.find(ReceivablePayment, { where: { tenantId: s.tenantId, cashSessionId: s.id } }),
      manager.find(OrderPayment, { where: { tenantId: s.tenantId, cashSessionId: s.id, status: 'VERIFICADO' } }),
      manager.find(CashMovement, { where: { tenantId: s.tenantId, sessionId: s.id } }),
      manager.find(PaymentMethodConfig, { where: { tenantId: s.tenantId } }),
    ]);
    return summarizeSession({
      openingCash: Number(s.openingCash),
      sales: sales.map((x) => ({ ...x, total: Number(x.total) })),
      creditPayments: creditPayments.map((p) => ({ method: p.method, amount: Number(p.amount), paymentMethodId: p.paymentMethodId })),
      orderPayments: orderPayments.map((p) => ({ method: p.method, amount: Number(p.amount), paymentMethodId: p.paymentMethodId })),
      movements: movements.map((m) => ({ type: m.type, amount: Number(m.amount) })),
      methods: methods.map((m) => ({ id: m.id, name: m.name, kind: m.kind, commissionPercent: Number(m.commissionPercent) || 0 })),
    });
  }

  private plain(s: CashSession) {
    const n = (v: any) => (v === null || v === undefined ? null : Number(v));
    const { closingSummary, ...rest } = s;
    return { ...rest, openingCash: Number(s.openingCash), expectedCash: n(s.expectedCash), countedCash: n(s.countedCash), difference: n(s.difference) };
  }

  private plainCut(c: CashCut) {
    const n = (v: any) => (v === null || v === undefined ? null : Number(v));
    return { ...c, expectedCash: Number(c.expectedCash), countedCash: n(c.countedCash), difference: n(c.difference) };
  }
}

const money = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`;
export { METHOD_KIND_LABELS };
