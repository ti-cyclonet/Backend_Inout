import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { BusinessParamsService } from '../config/business-params.service';
import { applyCollectionVisibility } from '../collections/collection-visibility';
import { MarketplaceConfig } from '../marketplace-config/entities/marketplace-config.entity';
import { MarketplaceConfigService } from '../marketplace-config/marketplace-config.service';
import { storeInfoFrom } from '../marketplace-config/store-info';
import { DeliveryOptions, resolveDeliveryOptions, resolveFulfillment } from '../orders/delivery-options';
import { onpremLicense } from '../onprem-license/onprem-license';
import { Order } from '../orders/entities/order.entity';
import { OrdersService } from '../orders/orders.service';
import { balanceDue, computePlanTerms, PaymentPlan, resolvePaymentOptions } from '../orders/payment-plans';
import { isOpenAt, nextOpening, resolveScheduling } from '../orders/scheduling';
import { PricingService } from '../promotions/pricing.service';
import { LimitEnforcementService } from '../usage-counters/limit-enforcement.service';
import { PartItemType, PartLineDto, PartOrderDto, PartQuoteDto, SearchPartsQuery } from './magenta-parts.dto';
import { cityKey, MagentaSales, resolveMagentaSales, searchWords, sellsToTechnicians, STORE_LEGAL_VERSIONS, validateMagentaSales, validateMarks } from './magenta-sales';

/** Formas de pago que no exigen una cuenta de cliente en la tienda. */
const GUEST_PLANS: PaymentPlan[] = ['CONTRA_ENTREGA', 'CONTADO', 'MITAD_MITAD'];
const MAX_RESULTS = 40;
const IDENTITY_TTL_MS = 10 * 60 * 1000;

interface Identity { name: string; nit: string; phone: string; address: string }

/** Artículo de un almacén, ya en unidades de venta. Nunca lleva costos. */
interface PartRow {
  storeId: string;
  itemType: PartItemType;
  itemId: string;
  name: string;
  brand: string | null;
  description: string | null;
  price: number;
  available: number;
  madeToOrder: boolean;
  imageUrl: string | null;
  /** El negocio lo ofrece a los técnicos. */
  marked: boolean;
}

/** Tabla de cada tipo de artículo. */
const TABLES: Record<PartItemType, string> = { product: 'products', material: 'materials', material_t: 'materials-t' };

/** Lo que ve el panel: `offered` = el tipo de negocio puede vender a técnicos; `articles` = los marcados que salen. */
export interface MagentaSettings extends MagentaSales { offered: boolean; articles: number }

/**
 * Repuestos para Magenta: el técnico busca y pide a los negocios que activaron
 * «Vender a técnicos de Magenta», y solo ve los artículos que marcaron como
 * repuesto o insumo. El pedido es uno normal de la tienda en línea
 * (origen MAGENTA); aquí solo se arma y se consulta. Lo usa el backend de
 * Magenta con la clave interna, no el navegador.
 */
@Injectable()
export class MagentaPartsService {
  private readonly logger = new Logger(MagentaPartsService.name);
  private readonly identities = new Map<string, { value: Identity; until: number }>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly configs: MarketplaceConfigService,
    private readonly params: BusinessParamsService,
    private readonly limits: LimitEnforcementService,
    private readonly pricing: PricingService,
    private readonly orders: OrdersService,
  ) {}

  // ─── Configuración del negocio ─────────────────────────────────────────────

  async getSettings(tenantId: string): Promise<MagentaSettings> {
    if (!(await this.offered(tenantId))) return { offered: false, enabled: false, city: '', articles: 0 };
    const [config, rows] = await Promise.all([this.configs.getConfig(tenantId), this.find([tenantId], { limit: 5000 })]);
    return { offered: true, ...resolveMagentaSales(config?.magentaSales), articles: rows.length };
  }

  /** Artículos que el negocio puede ofrecer (los de su tienda en línea), marcados o no. */
  async items(tenantId: string) {
    if (!(await this.offered(tenantId))) return [];
    return (await this.find([tenantId], { all: true, limit: 5000 }))
      .map(({ itemType, itemId, name, brand, price, available, madeToOrder, marked }) => ({ itemType, itemId, name, brand, price, available, madeToOrder, marked }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /** ¿Se le ofrece a su tipo de negocio? Si Authoriza no responde, no se castiga al negocio. */
  private async offered(tenantId: string): Promise<boolean> {
    // En un servidor propio no hay técnicos: Magenta solo consulta la nube
    if (onpremLicense.isOnprem()) return false;
    try {
      return sellsToTechnicians((await this.limits.fetchLimits(tenantId)).businessSector);
    } catch {
      return true;
    }
  }

  async updateSettings(tenantId: string, body: any): Promise<MagentaSettings> {
    if (body?.enabled === true && !(await this.offered(tenantId))) {
      throw new BadRequestException('Vender a técnicos de Magenta no aplica para tu tipo de negocio.');
    }
    const marks = validateMarks(body?.items);
    const config = await this.configs.configFor(tenantId);
    const business = await this.identity(config, true);
    const value = validateMagentaSales(body, business);
    if (value.enabled) await this.limits.assertFeature(tenantId, 'fTiendaOnline');
    config.magentaSales = value;
    await this.configs.save(config);
    for (const type of Object.keys(TABLES) as PartItemType[]) {
      for (const marked of [true, false]) {
        const ids = marks.filter((m) => m.itemType === type && m.marked === marked).map((m) => m.itemId);
        if (ids.length) {
          await this.dataSource.query(`UPDATE manufacturing."${TABLES[type]}" SET "blnMagentaPart" = $3 WHERE "strTenantId" = $1 AND "strId"::text = ANY($2)`, [tenantId, ids, marked]);
        }
      }
    }
    return this.getSettings(tenantId);
  }

  /** Nombre, NIT y contacto que el técnico ve antes de comprar. */
  private async identity(config: MarketplaceConfig, fresh = false): Promise<Identity> {
    const hit = this.identities.get(config.tenantId);
    if (!fresh && hit && hit.until > Date.now()) return hit.value;
    const p = await this.params.getParams(config.tenantId);
    const text = (k: string) => String(p?.[k] ?? '').trim();
    const value = {
      name: text('NEGOCIO_NOMBRE'),
      nit: text('NEGOCIO_NIT'),
      phone: text('NEGOCIO_TELEFONO') || storeInfoFrom(config).whatsapp,
      address: text('NEGOCIO_DIRECCION'),
    };
    // Si Authoriza no respondió no se guarda: se vuelve a intentar
    if (value.name) this.identities.set(config.tenantId, { value, until: Date.now() + IDENTITY_TTL_MS });
    return value;
  }

  // ─── Búsqueda ──────────────────────────────────────────────────────────────

  /** Negocios que venden a técnicos y pueden recibir pedidos hoy. */
  private async stores(storeId?: string): Promise<(MarketplaceConfig & { sales: MagentaSales })[]> {
    const rows = await this.dataSource.getRepository(MarketplaceConfig)
      .createQueryBuilder('c')
      .where(`c."magentaSales"->>'enabled' = 'true'`)
      .andWhere(storeId ? 'c."tenantId" = :storeId' : 'TRUE', { storeId })
      .getMany();
    const open = await Promise.all(rows.map((c) => this.canSell(c.tenantId)));
    return rows.filter((_, i) => open[i]).map((c) => Object.assign(c, { sales: resolveMagentaSales(c.magentaSales) })).filter((c) => c.sales.enabled);
  }

  /** Contrato activo de un tipo de negocio que vende a técnicos, con tienda en línea y sin la prueba vencida. Si Authoriza no responde, no se castiga al negocio. */
  private async canSell(tenantId: string): Promise<boolean> {
    try {
      if (!sellsToTechnicians((await this.limits.fetchLimits(tenantId)).businessSector)) return false;
    } catch (err) {
      if (err instanceof ForbiddenException) return false;
    }
    return (await this.limits.isFeatureEnabled(tenantId, 'fTiendaOnline')) && !(await this.limits.isTrialLocked(tenantId));
  }

  /**
   * Artículos de la tienda marcados para los técnicos (con `all`, también los
   * no marcados). Con `ids`, solo esos; con `words`, los que las tengan todas.
   */
  private async find(tenants: string[], filter: { ids?: string[]; words?: string[]; all?: boolean; limit?: number }): Promise<PartRow[]> {
    if (!tenants.length) return [];
    const args: any[] = [tenants];
    const conditions = (prefix: string, extra: string) => {
      const text = `translate(lower(concat_ws(' ', ${prefix}."strName", ${prefix}."strBrand", ${prefix}."strDescription"${extra})), 'áéíóúü', 'aeiouu')`;
      const parts: string[] = filter.all ? [] : [`${prefix}."blnMagentaPart"`];
      if (filter.ids) parts.push(`${prefix}."strId"::text = ANY($2)`);
      (filter.words || []).forEach((_, i) => parts.push(`strpos(${text}, $${i + 2}) > 0`));
      return parts.length ? ` AND ${parts.join(' AND ')}` : '';
    };
    if (filter.ids) args.push(filter.ids);
    else args.push(...(filter.words || []));
    const limit = filter.limit || 300;
    const free = (a: string) => `(COALESCE(${a}."ingQuantity", 0) - COALESCE(${a}."ingReservedStock", 0))`;
    const image = (a: string, type: string) =>
      `(SELECT i."strImageUrl" FROM manufacturing.images i WHERE i."strEntityId" = ${a}."strId" AND i."strEntityType" = '${type}' AND i."strStatus" = 'active' ORDER BY i."dtmCreationDate" LIMIT 1)`;
    // Los productos «para armar» necesitan opciones que Magenta no pide: no salen
    const products = this.dataSource.query(
      `SELECT p."strId", p."strTenantId" AS "storeId", p."strName" AS name, p."strBrand" AS brand, p."strDescription" AS description,
              p."fltPrice" AS price, ${free('p')} AS available, p."blnMadeToOrder" AS "madeToOrder", p."blnMagentaPart" AS marked, p."strCollectionId", ${image('p', 'product')} AS "imageUrl"
         FROM manufacturing.products p
        WHERE p."strTenantId" = ANY($1) AND p."blnMarketplaceVisible" AND lower(p."strStatus") = 'active' AND p."fltPrice" > 0
          AND (p."jsonChoiceGroups" IS NULL OR json_typeof(p."jsonChoiceGroups") <> 'array' OR json_array_length(p."jsonChoiceGroups") = 0)
          ${conditions('p', '')}
        ORDER BY p."strName" LIMIT ${limit}`, args);
    const materials = (table: string, imageType: string, made: string, alive: string) => this.dataSource.query(
      `SELECT m."strId", m."strTenantId" AS "storeId", m."strName" || ' - ' || m."strSalePresentation" AS name, m."strBrand" AS brand, m."strDescription" AS description,
              m."fltSalePrice" AS price, ${free('m')} / m."fltPresentationQuantity" AS available, ${made} AS "madeToOrder", m."blnMagentaPart" AS marked, ${image('m', imageType)} AS "imageUrl"
         FROM manufacturing."${table}" m
        WHERE m."strTenantId" = ANY($1) AND m."blnForResale" AND m."blnMarketplaceVisible" AND lower(m."strStatus") = 'active'
          AND m."fltSalePrice" > 0 AND m."fltPresentationQuantity" > 0 ${alive} ${conditions('m', ', m."strSalePresentation"')}
        ORDER BY m."strName" LIMIT ${limit}`, args);
    const [p, m, t] = await Promise.all([
      products,
      materials('materials', 'material', 'false', 'AND m."dtmDeletedAt" IS NULL'),
      materials('materials-t', 'material-t', 'm."blnMadeToOrder"', ''),
    ]);
    // Colecciones por temporada: fuera de sus fechas no se venden
    const visible = await applyCollectionVisibility(this.dataSource, p as any[]);
    const row = (itemType: PartItemType) => (r: any): PartRow => ({
      storeId: r.storeId, itemType, itemId: r.strId, name: r.name, brand: r.brand || null, description: r.description || null,
      price: Number(r.price), available: Math.max(0, Math.floor(Number(r.available) || 0)), madeToOrder: !!r.madeToOrder, imageUrl: r.imageUrl || null, marked: !!r.marked,
    });
    return [...visible.map(row('product')), ...m.map(row('material')), ...t.map(row('material_t'))];
  }

  /** Repuestos que se pueden pedir ya: primero los de la ciudad del técnico y luego por precio. */
  async search(query: SearchPartsQuery) {
    const words = searchWords(query.q);
    if (!words.length && !query.storeId) return [];
    const stores = await this.stores(query.storeId);
    const byId = new Map(stores.map((s) => [s.tenantId, s]));
    const mine = cityKey(query.city);
    const near = (r: PartRow) => !!mine && cityKey(byId.get(r.storeId)!.sales.city) === mine;
    const rows = (await this.find([...byId.keys()], { words }))
      .filter((r) => r.available > 0 || r.madeToOrder)
      .sort((a, b) => Number(near(b)) - Number(near(a)) || a.price - b.price)
      .slice(0, MAX_RESULTS);
    const names = new Map(await Promise.all([...new Set(rows.map((r) => r.storeId))].map(async (id) => {
      const s = byId.get(id)!;
      return [id, (await this.identity(s)).name || s.slug || 'Almacén'] as const;
    })));
    return rows.map(({ storeId, marked: _marked, ...r }) => ({
      ...r,
      description: r.description?.slice(0, 300) || null,
      store: { id: storeId, name: names.get(storeId)!, city: byId.get(storeId)!.sales.city, near: !!mine && cityKey(byId.get(storeId)!.sales.city) === mine },
    }));
  }

  /** Almacenes con algo para vender: Magenta enciende el buscador por ciudad. */
  async availability(city?: string) {
    const stores = await this.stores();
    const stocked = new Set((await this.find(stores.map((s) => s.tenantId), {})).filter((r) => r.available > 0).map((r) => r.storeId));
    const counts = new Map<string, number>();
    for (const s of stores) if (stocked.has(s.tenantId)) counts.set(cityKey(s.sales.city), (counts.get(cityKey(s.sales.city)) || 0) + 1);
    return { inCity: counts.get(cityKey(city)) || 0, largestCity: Math.max(0, ...counts.values()) };
  }

  // ─── Cotizar y pedir ───────────────────────────────────────────────────────

  private async store(storeId: string) {
    const [store] = await this.stores(storeId);
    if (!store) throw new NotFoundException({ code: 'UNAVAILABLE', message: 'El negocio no vende a técnicos de Magenta.' });
    const identity = await this.identity(store);
    if (!identity.name || !identity.nit) throw new NotFoundException({ code: 'UNAVAILABLE', message: 'Faltan los datos del negocio.' });
    return { store, identity };
  }

  /** Precio, entrega, formas de pago y existencias, calculados por el servidor. */
  async quote(dto: PartQuoteDto) {
    const { store, identity } = await this.store(dto.storeId);
    const lines = mergeLines(dto.items);
    const rows = await this.find([store.tenantId], { ids: lines.map((l) => l.itemId) });
    const found = lines.map((l) => rows.find((r) => r.itemType === l.itemType && r.itemId === l.itemId));
    if (found.some((r) => !r)) throw new NotFoundException({ code: 'ITEM_GONE', message: 'Un artículo ya no está disponible.' });

    const priced = await this.pricing.priceLines(
      store.tenantId,
      lines.map((l, i) => ({ productId: l.itemId, itemType: l.itemType, productName: found[i]!.name, quantity: l.quantity })),
      'MARKETPLACE', 'ENFORCE',
    );
    const items = lines.map((l, i) => {
      const r = found[i]!;
      return {
        itemType: l.itemType, itemId: l.itemId, name: r.name, imageUrl: r.imageUrl, quantity: l.quantity,
        unitPrice: Number(priced.items[i].unitPrice), subtotal: Number(priced.items[i].subtotal),
        available: r.available, madeToOrder: r.madeToOrder, short: r.available < l.quantity && !r.madeToOrder,
      };
    });

    const delivery = resolveDeliveryOptions(store.deliveryOptions, (store.menuExtras as any)?.deliveryZones);
    const deliveryFee = feeOf(dto, delivery);
    const total = Math.round((priced.subtotal + (deliveryFee || 0)) * 100) / 100;
    const options = resolvePaymentOptions(store.paymentOptions);
    const hasMadeToOrder = items.some((i) => i.available < i.quantity && i.madeToOrder);
    const plans = GUEST_PLANS.flatMap((plan) => {
      try {
        return [{ plan, depositRequired: computePlanTerms(plan, options, { total, hasAccount: false, hasMadeToOrder }).depositRequired }];
      } catch {
        return []; // esta tienda no la ofrece para este pedido
      }
    });
    const schedule = resolveScheduling(store.scheduling);
    const open = !schedule.onlyDuringHours || isOpenAt(schedule, new Date());
    return {
      store: { id: store.tenantId, slug: store.slug, city: store.sales.city, whatsapp: storeInfoFrom(store).whatsapp || null, ...identity },
      items, subtotal: priced.subtotal, deliveryFee, total, delivery, plans, open,
      opensAt: open ? null : nextOpening(schedule, new Date())?.at ?? null,
      legal: STORE_LEGAL_VERSIONS,
    };
  }

  /** Crea el pedido en la tienda. Repetir el mismo `ref` devuelve el que ya existe. */
  async order(dto: PartOrderDto, attempt = 1): Promise<ReturnType<typeof view>> {
    const repo = this.dataSource.getRepository(Order);
    const existing = await repo.findOne({ where: { externalRef: dto.ref } });
    if (existing) return view(existing);

    const q = await this.quote(dto);
    const reject = (code: string, message: string) => new ConflictException({ code, message });
    if (!q.open) throw reject('CLOSED', 'La tienda está cerrada.');
    if (q.items.some((i) => i.short)) throw reject('NO_STOCK', 'No hay existencias suficientes.');
    if (!dto.fulfillment || q.deliveryFee === null) throw reject('DELIVERY', 'La tienda no ofrece esa entrega.');
    if (!q.plans.some((p) => p.plan === dto.paymentPlan)) throw reject('PAYMENT', 'La tienda no ofrece esa forma de pago.');
    if (Math.abs(q.total - dto.expectedTotal) >= 1) throw reject('PRICE_CHANGED', 'El precio cambió.');

    try {
      const { order } = await this.orders.createFromMarketplace({
        tenantId: dto.storeId,
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        customerAddress: dto.fulfillment === 'DELIVERY' ? dto.customerAddress : undefined,
        items: q.items.map((i) => ({ productId: i.itemId, itemType: i.itemType, productName: i.name, quantity: i.quantity, unitPrice: i.unitPrice, subtotal: i.subtotal })),
        notes: dto.notes, subtotal: q.subtotal, tax: 0, total: q.subtotal,
        acceptTerms: true, acceptHabeasData: true, termsVersion: dto.termsVersion, habeasDataVersion: dto.habeasDataVersion,
        paymentPlan: dto.paymentPlan, fulfillment: dto.fulfillment, deliveryZone: dto.deliveryZone,
        deliveryLatitude: dto.latitude, deliveryLongitude: dto.longitude,
      }, { ipAddress: dto.ipAddress || null, userAgent: dto.userAgent || null }, { source: 'MAGENTA', externalRef: dto.ref });
      return view(order);
    } catch (err) {
      // Dos envíos a la vez del mismo pedido: vale el primero
      const twin = await repo.findOne({ where: { externalRef: dto.ref } });
      if (twin) return view(twin);
      // Otro cliente tomó ese consecutivo en el mismo instante (23505): se pide con el siguiente
      if ((err as any)?.code === '23505' && attempt < 4) return this.order(dto, attempt + 1);
      if (!(err instanceof HttpException) || err.getStatus() >= 500) throw err;
      this.logger.warn(`Pedido de Magenta rechazado (${dto.storeId}): ${err.message}`);
      throw reject('REJECTED', err.message);
    }
  }

  /** Estado de los pedidos de Magenta. Los que no existen no salen. */
  async status(refs: string[]) {
    return (await this.dataSource.getRepository(Order).find({ where: { externalRef: In(refs) } })).map(view);
  }
}

/** El mismo artículo dos veces es una sola línea. */
function mergeLines(items: PartLineDto[]): PartLineDto[] {
  const out = new Map<string, PartLineDto>();
  for (const l of items) {
    const key = `${l.itemType}:${l.itemId}`;
    out.set(key, { ...l, quantity: (out.get(key)?.quantity || 0) + l.quantity });
  }
  return [...out.values()];
}

/** Valor del domicilio; null si la tienda no ofrece esa entrega o falta elegir la zona. */
function feeOf(dto: PartQuoteDto, options: DeliveryOptions): number | null {
  if (!dto.fulfillment) return null;
  try {
    return resolveFulfillment(dto.fulfillment, 'por confirmar', options, dto.deliveryZone).deliveryFee;
  } catch {
    return null;
  }
}

/** Lo que Magenta necesita de un pedido. */
function view(o: Order) {
  return {
    ref: o.externalRef,
    orderCode: o.orderCode,
    trackingToken: o.trackingToken,
    status: o.status,
    fulfillment: o.fulfillment,
    items: (o.items || []).map((i: any) => ({ name: i.productName, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), subtotal: Number(i.subtotal) })),
    deliveryFee: Number(o.deliveryFee) || 0,
    total: Number(o.total),
    paymentPlan: o.paymentPlan,
    paymentStatus: o.paymentStatus,
    balanceDue: balanceDue(o),
    depositDeadline: o.depositDeadline,
  };
}
