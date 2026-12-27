import { BusinessModulesService } from '../business-modules/business-modules.service';
import { LotsService } from '../lots/lots.service';
import { LotPick } from '../lots/fefo';
import { Injectable, NotFoundException, BadRequestException, HttpException, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, Between, In, IsNull, Not, Raw } from 'typeorm';
import { MAX_ACCOUNT_ORDERS, customerOrderSummary } from './customer-orders';
import { Order, OrderStatus } from './entities/order.entity';
import { Product } from '../products/entities/product.entity';
import { ProductsService } from '../products/products.service';
import { SupplierLinksService } from './supplier-links/supplier-links.service';
import { SupplierOrderRef, WORKSHOP_NOT_STARTED, allReceived, planForward } from './supplier-links/supplier-links-rules';

import { InventoryMovement } from '../inventory-movements/entities/inventory-movement.entity';
import { CreateOrderDto, OrderSlotsQueryDto } from './dto/create-order.dto';
import { CreateMarketplaceOrderDto, MarketplaceSlotsQueryDto } from './dto/create-marketplace-order.dto';
import { CreditService } from '../credit/credit.service';
import { applyStockDelta, movementTarget, resolveStockLines } from '../common/stock-availability';
import { itemsNeedProduction, orderNeedsProduction, previewOrderStock, reservedLines, reserveManufactured, reserveOrderStock, toManufactureOf } from '../common/order-stock';
import { expandComboLines } from '../combos/combo-lines';
import { PricingService } from '../promotions/pricing.service';
import { assertOpenForAsap, assertSlotAvailable, bogotaDate, bogotaToUtc, buildSlots, resolveScheduling } from './scheduling';
import { DiningService } from '../dining/dining.service';
import { MarketplaceConfigService } from '../marketplace-config/marketplace-config.service';
import { BusinessParamsService, taxOn } from '../config/business-params.service';
import {
  balanceDue,
  computePaymentStatus,
  computePlanTerms,
  isDepositCovered,
  PaymentPlan,
  PLANS_WITH_DEPOSIT,
  resolvePaymentOptions,
} from './payment-plans';
import { randomBytes } from 'crypto';
import { OrderSettings } from './entities/order-settings.entity';
import {
  estimateQueue,
  OrderTimingSettings,
  QueueOrder,
  resolveTimingSettings,
  stageDueAt,
} from './order-timing';
import { FulfillmentResult, resolveDeliveryOptions, resolveFulfillment } from './delivery-options';
import { choicesExtra, validateLineChoices } from '../products/product-choices';
import { resolveOrderCustom, validateLineCustom } from './order-custom';
import { groupComboLines } from '../combos/combo-lines';
import { computeSaleProfit, SaleProfit, stockUnitCost } from '../common/sale-profit';
import { GiftCardsService, StoreCustomer } from './gift-cards/gift-cards.service';
import { depositWithGiftCards, isGiftCardLine } from './gift-cards/gift-cards';
import { resolveMenuExtras } from '../marketplace-config/menu-extras';
import { assertCollectionsOrderable } from '../collections/collection-visibility';
import { orderLeadColumns, orderLeadHours } from '../common/lead-time';

/** Origen (IP / navegador) de la aceptación de términos en el MarketPlace. */
export interface ConsentMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order)
    private orderRepository: Repository<Order>,
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(InventoryMovement)
    private inventoryMovementRepository: Repository<InventoryMovement>,
    @InjectRepository(OrderSettings)
    private orderSettingsRepository: Repository<OrderSettings>,
    private dataSource: DataSource,
    private creditService: CreditService,
    private marketplaceConfigService: MarketplaceConfigService,
    private pricingService: PricingService,
    private giftCardsService: GiftCardsService,
    private businessParamsService: BusinessParamsService,
    private dining: DiningService,
    private supplierLinks: SupplierLinksService,
    private productsService: ProductsService,
    @Optional() private lots?: LotsService,
    @Optional() private modules?: BusinessModulesService,
  ) {}

  private readonly supplierLog = new Logger('TallerEnlazado');

  /**
   * MarketPlace: el SERVIDOR pone el precio de cada línea (precio normal y
   * mejor promoción vigente), el subtotal y el total. Antes se tomaban los
   * del navegador, que el comprador podía alterar.
   */
  private async priceMarketplaceOrder(createDto: CreateMarketplaceOrderDto): Promise<void> {
    // Colección por temporada que aún no empieza o ya cerró: no se puede pedir
    await assertCollectionsOrderable(this.dataSource, createDto.tenantId, createDto.items as any);
    // Bonos de regalo: valor validado contra la tienda, sin stock ni promociones
    const { giftLines, otherItems } = await this.giftCardsService.prepareLines(createDto.tenantId, createDto.items);
    if (giftLines.length && createDto.giftCardIds?.length) {
      throw new BadRequestException('Los bonos de regalo no se pueden pagar con otros bonos.');
    }
    const priced = await this.pricingService.priceLines(createDto.tenantId, otherItems, 'MARKETPLACE', 'ENFORCE');
    const giftTotal = giftLines.reduce((s, l) => s + l.subtotal, 0);
    createDto.items = [...(priced.items || []), ...giftLines];
    createDto.subtotal = priced.subtotal + giftTotal;
    createDto.tax = 0;
    createDto.total = priced.subtotal + giftTotal;
    await this.applyLineChoices(createDto);
    await this.applyLineCustom(createDto);
  }

  /**
   * Condiciones de compra por prenda (talla, medidas, tela, color,
   * indicaciones): se validan contra la configuración de la tienda y quedan
   * en `custom` de cada línea. Si la tienda no las pide, se descarta lo
   * enviado. No cambian el precio.
   */
  private async applyLineCustom(createDto: CreateMarketplaceOrderDto): Promise<void> {
    const lines = (createDto.items || []).filter((l: any) => ['product', 'material', 'material_t'].includes(l?.itemType || 'product'));
    const any = (createDto.items || []).some((l: any) => l?.custom);
    const settings = any || lines.length
      ? resolveOrderCustom((await this.marketplaceConfigService.getConfig(createDto.tenantId))?.orderCustom)
      : null;
    for (const line of (createDto.items || []) as any[]) {
      const eligible = lines.includes(line);
      const custom = eligible && settings ? validateLineCustom(settings, line.custom, line.productName || 'el producto') : null;
      if (custom) line.custom = custom;
      else delete line.custom;
    }
  }

  /**
   * Productos "para armar": valida lo que escogió el cliente contra los grupos
   * del producto y las listas vigentes de la carta, y deja en la línea los
   * nombres de la carta. En productos sin opciones se descarta lo enviado.
   * Las opciones con precio (adiciones) suman a la unidad, al subtotal y al
   * total con el precio de la carta (no el del navegador).
   */
  private async applyLineChoices(createDto: CreateMarketplaceOrderDto): Promise<void> {
    const lines = (createDto.items || []).filter((l: any) => l?.productId && (l.itemType || 'product') === 'product');
    if (!lines.length) return;
    const ids = [...new Set(lines.map((l) => l.productId))];
    let products: Product[] = [];
    try {
      products = await this.productRepository.find({
        where: { strId: In(ids), strTenantId: createDto.tenantId },
        select: ['strId', 'strName', 'jsonChoiceGroups'],
      });
    } catch {
      products = []; // id con formato inválido: lo reporta el flujo de stock
    }
    const byId = new Map(products.map((p) => [p.strId, p]));
    const needsMenu = products.some((p) => p.jsonChoiceGroups?.length);
    const blocks = needsMenu
      ? resolveMenuExtras((await this.marketplaceConfigService.getConfig(createDto.tenantId))?.menuExtras).blocks
      : [];
    for (const line of lines as any[]) {
      const product = byId.get(line.productId);
      const choices = product?.jsonChoiceGroups?.length
        ? validateLineChoices(product.strName, product.jsonChoiceGroups, blocks, line.choices)
        : [];
      if (choices.length) line.choices = choices;
      else delete line.choices;
      const extra = choicesExtra(choices);
      if (extra > 0) {
        const qty = Number(line.quantity) || 0;
        line.unitPrice = (Number(line.unitPrice) || 0) + extra;
        if (line.listPrice !== undefined) line.listPrice = (Number(line.listPrice) || 0) + extra;
        line.subtotal = (Number(line.subtotal) || 0) + extra * qty;
        createDto.subtotal = (Number(createDto.subtotal) || 0) + extra * qty;
        createDto.total = (Number(createDto.total) || 0) + extra * qty;
      }
    }
  }

  /**
   * Entrega del pedido (a domicilio o recoger): valida la modalidad contra la
   * tienda y suma el valor del domicilio al total. Va justo después del precio
   * del servidor y antes del cupo de crédito y del plan de pago, que usan el total.
   */
  private async resolveOrderDelivery(createDto: CreateMarketplaceOrderDto): Promise<FulfillmentResult> {
    // Solo bonos de regalo: no hay nada que entregar (ni domicilio ni dirección)
    const giftOnly = (createDto.items || []).length > 0 && createDto.items.every(isGiftCardLine);
    const requested = giftOnly ? undefined : createDto.fulfillment;
    const config = requested ? await this.marketplaceConfigService.getConfig(createDto.tenantId) : null;
    const delivery = resolveFulfillment(
      requested,
      giftOnly ? undefined : createDto.customerAddress,
      resolveDeliveryOptions(config?.deliveryOptions, (config?.menuExtras as any)?.deliveryZones),
      createDto.deliveryZone,
    );
    if (delivery.deliveryFee > 0) createDto.total = (Number(createDto.total) || 0) + delivery.deliveryFee;
    return delivery;
  }

  // ─── Tiempos por etapa y cola ───

  async getTimingSettings(tenantId: string): Promise<OrderTimingSettings> {
    const saved = await this.orderSettingsRepository.findOne({ where: { tenantId } });
    return resolveTimingSettings(saved as any);
  }

  async updateTimingSettings(tenantId: string, body: Partial<OrderTimingSettings>): Promise<OrderTimingSettings> {
    const existing = await this.orderSettingsRepository.findOne({ where: { tenantId } });
    // Sin `shifts` en el cuerpo se conservan los turnos guardados
    const settings = resolveTimingSettings({ ...body, shifts: body?.shifts !== undefined ? body.shifts : existing?.shifts } as any);
    await this.orderSettingsRepository.save({
      ...(existing || {}),
      tenantId,
      stageDurations: settings.stageDurations as Record<string, number>,
      productionCapacity: settings.productionCapacity,
      shifts: settings.shifts,
    });
    return settings;
  }

  /** Registra la entrada del pedido a una etapa: hora, vencimiento e historial. */
  private enterStage(order: Order, status: OrderStatus, settings: OrderTimingSettings, now = new Date()) {
    const history = [...(order.statusHistory || [])];
    const last = history[history.length - 1];
    if (last && !last.leftAt) last.leftAt = now.toISOString();
    const due = stageDueAt(settings, status, now, orderLeadHours(order), order.productionBatchMinutes);
    history.push({
      status,
      enteredAt: now.toISOString(),
      expectedMinutes: due ? Math.round((due.getTime() - now.getTime()) / 60000) : null,
    });
    order.statusHistory = history;
    order.stageEnteredAt = now;
    order.stageDueAt = due;
  }

  private toQueueOrder(o: Order): QueueOrder {
    return {
      id: o.id,
      status: o.status,
      stageEnteredAt: o.stageEnteredAt || null,
      createdAt: o.createdAt,
      leadHours: orderLeadHours(o),
      batchMinutes: o.productionBatchMinutes || null,
      scheduledStart: o.scheduledStart ? new Date(o.scheduledStart) : null,
      needsProduction: orderNeedsProduction(o as any),
    };
  }

  // ─── Pedidos programados ───

  /** Pedidos ya programados en un día, por inicio de franja (para el cupo). */
  private async takenSlots(tenantId: string, date: string, excludeOrderId?: string): Promise<Map<number, number>> {
    const rows = await this.orderRepository.find({
      where: {
        tenantId,
        status: Not(OrderStatus.CANCELLED),
        scheduledStart: Between(bogotaToUtc(date, 0), bogotaToUtc(date, 24 * 60)),
      },
      select: ['id', 'scheduledStart'],
    });
    const taken = new Map<number, number>();
    for (const r of rows) {
      if (r.id === excludeOrderId) continue;
      const k = new Date(r.scheduledStart!).getTime();
      taken.set(k, (taken.get(k) || 0) + 1);
    }
    return taken;
  }

  /**
   * Franjas de un día para lo que hay en el carrito: considera la cola de
   * producción y el tiempo de fabricación de lo que falte en stock.
   */
  async getMarketplaceSlots(query: MarketplaceSlotsQueryDto) {
    return this.getSlots(query.tenantId, query.date, query.items || []);
  }

  /** Franjas para un pedido del panel (la tienda sale del token). */
  async getPanelSlots(tenantId: string, query: OrderSlotsQueryDto) {
    return this.getSlots(tenantId, query.date, query.items || []);
  }

  private async getSlots(tenantId: string, date: string, items: any[]) {
    const config = await this.marketplaceConfigService.getConfig(tenantId);
    const scheduling = resolveScheduling(config?.scheduling);
    if (!scheduling.enabled) return { enabled: false, date, earliestReadyAt: null, slotMinutes: scheduling.slotMinutes, slots: [] };

    const expanded = await expandComboLines(this.dataSource.manager, tenantId, items);
    const preview = await previewOrderStock(this.dataSource.manager, tenantId, expanded);
    const timing = await this.getTimingSettings(tenantId);
    const earliestReadyAt = await this.estimateReadyForNewOrder(tenantId, preview.leadHours, timing, preview.hasMadeToOrder || itemsNeedProduction(expanded), preview.batchMinutes);
    const slots = buildSlots(date, scheduling, {
      now: new Date(),
      earliestReadyAt,
      takenBySlotStart: await this.takenSlots(tenantId, date),
    });
    return { enabled: true, date, earliestReadyAt, slotMinutes: scheduling.slotMinutes, slots };
  }

  /**
   * Franja de un pedido del panel. Con la programación de la tienda activa se
   * valida igual que en el MarketPlace, salvo `override`: el negocio puede
   * acordar con el cliente una franja llena o fuera de los tiempos. Sin
   * programación activa se acepta la hora dada con una franja de 60 min.
   */
  private async resolvePanelSchedule(
    tenantId: string,
    scheduledStart: string,
    items: any[],
    override: boolean,
    excludeOrderId?: string,
  ): Promise<{ start: Date; end: Date }> {
    const at = new Date(scheduledStart);
    if (isNaN(at.getTime())) throw new BadRequestException('Fecha y hora de entrega no válidas.');
    const scheduling = resolveScheduling((await this.marketplaceConfigService.getConfig(tenantId))?.scheduling);
    const minutes = scheduling.enabled ? scheduling.slotMinutes : 60;
    if (!scheduling.enabled || override) {
      return { start: at, end: new Date(at.getTime() + minutes * 60000) };
    }

    const preview = await previewOrderStock(this.dataSource.manager, tenantId, items);
    const earliestReadyAt = await this.estimateReadyForNewOrder(tenantId, preview.leadHours, await this.getTimingSettings(tenantId), preview.hasMadeToOrder || itemsNeedProduction(items), preview.batchMinutes);
    const taken = await this.takenSlots(tenantId, bogotaDate(at), excludeOrderId);
    return assertSlotAvailable(at, scheduling, { now: new Date(), earliestReadyAt, takenBySlotStart: taken });
  }

  /** Agenda del panel: pedidos programados entre dos fechas (YYYY-MM-DD, hora de Colombia). */
  async getAgenda(tenantId: string, from?: string, to?: string) {
    const valid = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    const start = valid(from) || bogotaDate(new Date());
    const end = valid(to) || start;
    const orders = await this.orderRepository.find({
      where: {
        tenantId,
        status: Not(In([OrderStatus.CANCELLED])),
        scheduledStart: Between(bogotaToUtc(start, 0), bogotaToUtc(end, 24 * 60)),
      },
      order: { scheduledStart: 'ASC' },
    });
    return { from: start, to: end, data: orders };
  }

  /**
   * Estado del kanban: vencimiento de la etapa de cada pedido activo y, para
   * la cola de producción, posición, espera e inicio/fin estimados.
   */
  async getQueue(tenantId: string) {
    const settings = await this.getTimingSettings(tenantId);
    const active = await this.orderRepository.find({
      where: [
        { tenantId, status: OrderStatus.DRAFT },
        { tenantId, status: OrderStatus.CONFIRMED },
        { tenantId, status: OrderStatus.IN_PRODUCTION },
        { tenantId, status: OrderStatus.READY },
        { tenantId, status: OrderStatus.OUT_FOR_DELIVERY },
        { tenantId, status: OrderStatus.DELIVERED },
      ],
    });
    const now = new Date();
    const estimates = new Map(estimateQueue(active.map((o) => this.toQueueOrder(o)), settings, now).map((e) => [e.id, e]));
    // Comprobantes de clientes por verificar, para marcarlos en las tarjetas
    const pendingRows: { orderId: string; total: string }[] = await this.dataSource.query(
      `SELECT "orderId", COUNT(*) AS total FROM manufacturing.order_payments
        WHERE "tenantId" = $1 AND status = 'PENDIENTE_VERIFICACION' GROUP BY "orderId"`,
      [tenantId],
    );
    const pendingVouchers = new Map(pendingRows.map((r) => [r.orderId, Number(r.total)]));
    return {
      settings,
      orders: active.map((o) => {
        const due = o.stageDueAt ? new Date(o.stageDueAt) : null;
        const est = estimates.get(o.id);
        return {
          orderId: o.id,
          status: o.status,
          // false = nada por fabricar: de Confirmado (alistando) pasa a Listo
          needsProduction: orderNeedsProduction(o as any),
          stageEnteredAt: o.stageEnteredAt,
          stageDueAt: due,
          // Positivo = atrasado; negativo = minutos que le quedan
          overdueMinutes: due ? Math.round((now.getTime() - due.getTime()) / 60000) : null,
          scheduledStart: o.scheduledStart,
          scheduledEnd: o.scheduledEnd,
          pendingVouchers: pendingVouchers.get(o.id) || 0,
          queuePosition: est?.queuePosition ?? null,
          waitMinutes: est?.waitMinutes ?? null,
          estimatedStartAt: est?.estimatedStartAt ?? null,
          estimatedReadyAt: est?.estimatedReadyAt ?? null,
        };
      }),
    };
  }

  /**
   * Pantalla de preparación: lo que la cocina tiene por hacer, del más antiguo
   * al más nuevo, con los tiempos de la cola. Sin bonos de regalo (no se
   * preparan) ni datos de pago o de contacto del cliente.
   */
  async getKitchen(tenantId: string) {
    const queue = await this.getQueue(tenantId);
    const info = new Map(queue.orders.map((q) => [q.orderId, q]));
    const orders = await this.orderRepository.find({
      where: [
        { tenantId, status: OrderStatus.CONFIRMED },
        { tenantId, status: OrderStatus.IN_PRODUCTION },
        { tenantId, status: OrderStatus.READY },
      ],
      order: { createdAt: 'ASC' },
    });
    const dineIds = orders.filter((o) => o.fulfillment === 'DINE_IN').map((o) => o.id);
    const tablesOf = dineIds.length ? await this.dining.tableLabelsForOrders(tenantId, dineIds).catch(() => new Map()) : new Map();
    return {
      serverTime: new Date(),
      stageDurations: queue.settings?.stageDurations || {},
      orders: orders
        .map((o) => {
          const q = info.get(o.id);
          return {
            table: tablesOf.get(o.id)?.table || null,
            id: o.id,
            orderCode: o.orderCode,
            status: o.status,
            customerName: o.customerName,
            notes: o.notes || null,
            fulfillment: o.fulfillment || null,
            deliveryZone: o.deliveryZone || null,
            createdAt: o.createdAt,
            // Combos agrupados con lo que incluyen; productos para armar con lo escogido
            items: groupComboLines((o.items || []).filter((i) => i.itemType !== 'gift_card')).map((l) => ({
              productName: l.name,
              quantity: Number(l.quantity) || 0,
              ...(l.options?.length ? { options: l.options } : {}),
              ...(l.components?.length ? { components: l.components } : {}),
            })),
            needsProduction: q?.needsProduction ?? true,
            stageEnteredAt: q?.stageEnteredAt ?? null,
            stageDueAt: q?.stageDueAt ?? null,
            scheduledStart: o.scheduledStart,
            scheduledEnd: o.scheduledEnd,
            estimatedStartAt: q?.estimatedStartAt ?? null,
            estimatedReadyAt: q?.estimatedReadyAt ?? null,
          };
        })
        .filter((o) => o.items.length > 0),
    };
  }

  /**
   * Entrega estimada de un pedido para su seguimiento público. Programado: su
   * franja. Si no, según la etapa: la cola de producción (espera + fabricación)
   * y luego los tiempos de Listo y En reparto. Null si no hay con qué estimar.
   */
  async estimateDelivery(order: Order): Promise<{ at: Date; end: Date | null; scheduled: boolean; late?: boolean } | null> {
    if (order.scheduledStart && ![OrderStatus.DELIVERED, OrderStatus.INVOICED, OrderStatus.CANCELLED].includes(order.status)) {
      const start = new Date(order.scheduledStart);
      const end = order.scheduledEnd ? new Date(order.scheduledEnd) : null;
      // Franja ya vencida y el pedido sin entregar: se avisa el retraso en vez
      // de mostrarla como si aún estuviera por llegar
      const late = (end || start).getTime() < Date.now();
      return { at: start, end, scheduled: true, ...(late ? { late: true } : {}) };
    }
    const settings = await this.getTimingSettings(order.tenantId);
    const minutes = (s: OrderStatus) => settings.stageDurations[s as keyof typeof settings.stageDurations] || 0;
    const now = new Date();
    const later = (d: Date | null) => (d && d.getTime() > now.getTime() ? d : now);
    const plus = (d: Date, m: number) => new Date(d.getTime() + m * 60000);

    let at: Date | null = null;
    if (order.status === OrderStatus.CONFIRMED || order.status === OrderStatus.IN_PRODUCTION) {
      const queued = await this.orderRepository.find({
        where: [
          { tenantId: order.tenantId, status: OrderStatus.CONFIRMED },
          { tenantId: order.tenantId, status: OrderStatus.IN_PRODUCTION },
        ],
      });
      const est = estimateQueue(queued.map((o) => this.toQueueOrder(o)), settings, now).find((e) => e.id === order.id);
      if (est) at = plus(est.estimatedReadyAt, minutes(OrderStatus.READY) + minutes(OrderStatus.OUT_FOR_DELIVERY));
    } else if (order.status === OrderStatus.READY) {
      at = plus(later(order.stageDueAt ? new Date(order.stageDueAt) : null), minutes(OrderStatus.OUT_FOR_DELIVERY));
    } else if (order.status === OrderStatus.OUT_FOR_DELIVERY) {
      at = order.stageDueAt ? later(new Date(order.stageDueAt)) : null;
    }
    // Sin tiempos configurados el cálculo daría "ahora": mejor no mostrar nada
    if (!at || at.getTime() <= now.getTime()) return null;
    return { at, end: null, scheduled: false };
  }

  /** Hora estimada de listo para un pedido que entra al final de la cola ahora (o que solo se alista). */
  private async estimateReadyForNewOrder(tenantId: string, leadHours: number, settings: OrderTimingSettings, needsProduction = true, batchMinutes: number[] | null = null): Promise<Date | null> {
    const queued = await this.orderRepository.find({
      where: [
        { tenantId, status: OrderStatus.CONFIRMED },
        { tenantId, status: OrderStatus.IN_PRODUCTION },
      ],
    });
    const now = new Date();
    const probe: QueueOrder = { id: '__new__', status: OrderStatus.CONFIRMED, stageEnteredAt: now, createdAt: now, leadHours, batchMinutes, needsProduction };
    const est = estimateQueue([...queued.map((o) => this.toQueueOrder(o)), probe], settings, now).find((e) => e.id === '__new__');
    // Sin tiempos configurados ni fabricación, no hay estimado que dar
    return est && est.estimatedReadyAt.getTime() > now.getTime() ? est.estimatedReadyAt : null;
  }

  /** Plan de pago pedido: paymentPlan (nuevo) o paymentPreference (checkout anterior). */
  private requestedPlan(createDto: CreateMarketplaceOrderDto): PaymentPlan | null {
    if (createDto.paymentPlan) return createDto.paymentPlan as PaymentPlan;
    return createDto.paymentPreference === 'CREDITO' ? 'CREDITO' : null;
  }

  private async getContractPrefix(tenantId: string): Promise<string> {
    try {
      const authorizaUrl = process.env.AUTHORIZA_API_URL || process.env.AUTHORIZA_URL || 'http://localhost:3000';
      const response = await fetch(`${authorizaUrl}/api/contracts/tenant/${tenantId}`);

      if (response.ok) {
        const contract = await response.json();
        return contract.codePrefix || 'ABC';
      }
    } catch (error) {
      console.error('Error obteniendo prefijo del contrato:', error);
    }

    return 'ABC';
  }

  private async generateOrderCode(tenantId: string): Promise<string> {
    const prefix = await this.getContractPrefix(tenantId);

    const lastOrder = await this.orderRepository
      .createQueryBuilder('order')
      .where('order.tenantId = :tenantId', { tenantId })
      .andWhere('order.orderCode IS NOT NULL')
      .andWhere('order.orderCode LIKE :pattern', { pattern: `${prefix}-PD-%` })
      .orderBy('order.orderCode', 'DESC')
      .getOne();

    let nextNumber = 1;
    if (lastOrder?.orderCode) {
      const parts = lastOrder.orderCode.split('-');
      const lastNumber = parseInt(parts[parts.length - 1]);
      if (!isNaN(lastNumber)) {
        nextNumber = lastNumber + 1;
      }
    }

    return `${prefix}-PD-${nextNumber.toString().padStart(5, '0')}`;
  }

  async create(createDto: CreateOrderDto, tenantId: string) {
    // Precio normal + promoción vigente (se respeta el precio que el usuario
    // haya escrito) y combos virtuales -> sus componentes
    createDto.items = (await this.pricingService.priceLines(tenantId, createDto.items, 'POS', 'SUGGEST')).items;
    createDto.items = await expandComboLines(this.dataSource.manager, tenantId, createDto.items);
    const slot = createDto.scheduledStart
      ? await this.resolvePanelSchedule(tenantId, createDto.scheduledStart, createDto.items || [], !!createDto.allowSlotOverride)
      : null;
    const orderCode = await this.generateOrderCode(tenantId);
    // IVA/INC del período activo (sin parámetro no hay impuesto), no el que mande el cliente
    const subtotal = Number(createDto.subtotal) || 0;
    const discount = Number(createDto.discount) || 0;
    const tax = taxOn(subtotal, await this.businessParamsService.getParams(tenantId));

    const order = this.orderRepository.create({
      tenantId,
      orderCode,
      source: 'PANEL',
      status: OrderStatus.DRAFT,
      customerId: createDto.customerId || null,
      customerName: createDto.customerName || null,
      items: createDto.items || null,
      notes: createDto.notes || null,
      // Programado: el día de entrega sale de la franja (lo usan cotización y remisión)
      deliveryDate: slot ? new Date(`${bogotaDate(slot.start)}T12:00:00-05:00`)
        : createDto.deliveryDate ? new Date(createDto.deliveryDate) : null,
      scheduledStart: slot?.start || null,
      scheduledEnd: slot?.end || null,
      // Enlace de seguimiento para compartir con el cliente
      trackingToken: randomBytes(24).toString('hex'),
      subtotal,
      tax,
      discount,
      total: subtotal + tax - discount,
    });
    this.enterStage(order, OrderStatus.DRAFT, await this.getTimingSettings(tenantId));

    const savedOrder = await this.orderRepository.save(order);
    return { message: 'Pedido creado exitosamente', order: savedOrder };
  }

  /** Checkout anónimo (sin sesión): sigue funcionando igual que antes — no es
   * obligatorio iniciar sesión para comprar. Si el comprador dio su correo,
   * además queda registrado en Authoriza como cliente potencial (best-effort,
   * no bloquea el pedido si esa llamada falla). */
  async createFromMarketplace(
    createDto: CreateMarketplaceOrderDto,
    meta: ConsentMeta = {},
    origin: { source: 'MAGENTA'; externalRef: string } | null = null,
  ) {
    // Usar un bono exige cuenta de cliente registrada en la tienda
    if (createDto.giftCardIds?.length) {
      throw new BadRequestException('Inicia sesión o crea tu cuenta en la tienda para pagar con tus bonos.');
    }
    await this.priceMarketplaceOrder(createDto);
    const delivery = await this.resolveOrderDelivery(createDto);
    const savedOrder = await this.saveMarketplaceOrder(createDto, {
      customerId: null,
      customerName: `${createDto.customerName} | ${createDto.customerPhone}${delivery.address ? ' | ' + delivery.address : ''}`,
    }, meta, delivery, null, origin);

    // Todo invitado queda como CLIENTE POTENCIAL en Authoriza (potential_users),
    // con o sin correo, para poder invitarlo luego a usar la aplicación.
    this.registerPotentialCustomer(createDto).catch((err) =>
      console.error('No se pudo registrar el cliente potencial en Authoriza:', err?.message),
    );

    const whatsapp = await this.getMarketplaceWhatsapp(createDto.tenantId);
    return {
      message: 'Pedido creado exitosamente desde marketplace',
      order: savedOrder,
      ...(whatsapp && { whatsapp }),
    };
  }

  /** Checkout de un clienteInout autenticado: el pedido queda vinculado a su
   * userId real de Authoriza en vez de solo un texto libre. */
  async createFromMarketplaceAuthenticated(createDto: CreateMarketplaceOrderDto, authUserId: string, meta: ConsentMeta = {}, authEmail: string | null = null) {
    // Primero el precio del servidor (con el domicilio): el cupo de crédito se valida con él
    await this.priceMarketplaceOrder(createDto);
    const delivery = await this.resolveOrderDelivery(createDto);
    // Compra a crédito: el cliente debe tener cupo disponible y estar al día.
    // La cuenta por cobrar se crea al facturar el pedido.
    if (this.requestedPlan(createDto) === 'CREDITO') {
      await this.creditService.assertCanRequestCreditPurchase(createDto.tenantId, authUserId, Number(createDto.total) || 0);
    }
    const savedOrder = await this.saveMarketplaceOrder(createDto, {
      customerId: authUserId,
      customerName: createDto.customerName,
    }, meta, delivery, createDto.giftCardIds?.length ? { customer: { id: authUserId, email: authEmail }, ids: createDto.giftCardIds } : null);

    const whatsapp = await this.getMarketplaceWhatsapp(createDto.tenantId);
    return {
      message: 'Pedido creado exitosamente desde marketplace',
      order: savedOrder,
      ...(whatsapp && { whatsapp }),
    };
  }

  /** Los pedidos del marketplace nacen ya CONFIRMED (sin pasar por DRAFT), así
   * que la reserva de stock que normalmente ocurre en updateStatus() al pasar
   * a CONFIRMED debe hacerse aquí mismo, dentro de una transacción, para que
   * quede reflejada de inmediato y no se pueda sobrevender. */
  private async saveMarketplaceOrder(
    createDto: CreateMarketplaceOrderDto,
    customer: { customerId: string | null; customerName: string },
    meta: ConsentMeta,
    delivery: FulfillmentResult,
    redeem: { customer: StoreCustomer; ids: string[] } | null = null,
    origin: { source: 'MAGENTA'; externalRef: string } | null = null,
  ) {
    const { tenantId } = createDto;

    // Invitado: la aceptación va con el pedido. Cliente con sesión
    // (customerId): ya la dio al registrarse/iniciar sesión (Authoriza).
    const isGuest = !customer.customerId;
    const accepted = createDto.acceptTerms === true && createDto.acceptHabeasData === true
      && !!createDto.termsVersion && !!createDto.habeasDataVersion;
    if (isGuest && !accepted) {
      throw new BadRequestException(
        'Debes aceptar los Términos y Condiciones y autorizar el tratamiento de tus datos personales para hacer el pedido.',
      );
    }
    const consents = accepted
      ? {
          termsVersion: createDto.termsVersion!,
          habeasDataVersion: createDto.habeasDataVersion!,
          acceptedAt: new Date().toISOString(),
          ipAddress: meta.ipAddress?.slice(0, 64) || null,
          userAgent: meta.userAgent?.slice(0, 500) || null,
        }
      : null;
    // Recoger en el local: la ubicación GPS no aplica
    const hasLocation = delivery.fulfillment !== 'PICKUP'
      && Number.isFinite(createDto.deliveryLatitude) && Number.isFinite(createDto.deliveryLongitude);
    const requestedPlan = this.requestedPlan(createDto);
    const options = requestedPlan ? resolvePaymentOptions((await this.marketplaceConfigService.getConfig(tenantId))?.paymentOptions) : null;
    const timing = await this.getTimingSettings(tenantId);
    const marketplaceConfig = await this.marketplaceConfigService.getConfig(tenantId);
    // Horario de atención: sin franja programada, la tienda debe estar abierta
    // (comprar solo bonos de regalo no depende del horario)
    const onlyGiftCards = (createDto.items || []).length > 0 && (createDto.items || []).every(isGiftCardLine);
    // Comer en el local: la hora la da la reserva de mesa, no las franjas de pedidos programados
    const dineIn = delivery.fulfillment === 'DINE_IN';
    let dineStart: Date | null = null;
    if (dineIn) {
      await this.dining.assertPreorderAllowed(tenantId);
      const r = createDto.reservation;
      if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(r.time))) {
        throw new BadRequestException('Elige la fecha y la hora de tu reserva para comer en el local.');
      }
      const [h, m] = String(r.time).split(':').map(Number);
      dineStart = bogotaToUtc(String(r.date), h * 60 + m);
    }
    if (!createDto.scheduledStart && !onlyGiftCards && !dineIn) {
      assertOpenForAsap(resolveScheduling(marketplaceConfig?.scheduling), new Date());
    }

    return this.dataSource.transaction(async (manager) => {
      // Bonos de regalo: no se expanden ni reservan stock
      const giftLines = (createDto.items || []).filter(isGiftCardLine);
      // Combos virtuales -> sus componentes (precio del combo prorrateado)
      createDto.items = await expandComboLines(manager, tenantId, (createDto.items || []).filter((i) => !isGiftCardLine(i)));
      // Reserva lo disponible; lo que falte de productos "bajo pedido" queda por fabricar
      const stock = await reserveOrderStock(manager, tenantId, createDto.items);

      // Bonos con los que paga (cliente con sesión): bloqueados hasta el commit
      const total = Number(createDto.total) || 0;
      const redeemCards = redeem ? await this.giftCardsService.lockForRedemption(manager, tenantId, redeem.customer, redeem.ids) : [];
      const allocation = this.giftCardsService.allocate(total, redeemCards);
      const bonoPaid = allocation.reduce((s, a) => s + a.amount, 0);
      const remaining = Math.round((total - bonoPaid) * 100) / 100;
      // Sin forma de pago elegida (tienda sin opciones) y con bono: el saldo, contra entrega
      const plan: PaymentPlan | null = requestedPlan || (bonoPaid > 0 ? (remaining >= 1 ? 'CONTRA_ENTREGA' : 'CONTADO') : null);

      // Condiciones del plan (montos y plazos calculados aquí, nunca del cliente)
      // El plan aplica sobre lo que queda por pagar después de los bonos
      const planTerms = requestedPlan && remaining >= 1
        ? computePlanTerms(requestedPlan, options!, {
            total: remaining,
            hasAccount: !!customer.customerId,
            hasMadeToOrder: stock.hasMadeToOrder,
          })
        : null;
      const terms = plan
        ? {
            depositRequired: depositWithGiftCards(total, bonoPaid, planTerms?.depositRequired || 0),
            depositDeadline: planTerms?.depositDeadline || null,
            layawayDeadline: planTerms?.layawayDeadline || null,
          }
        : null;

      // Hora estimada de listo (cola + fabricación) y, si se programó, validar la franja
      const earliestReadyAt = await this.estimateReadyForNewOrder(tenantId, stock.leadHours, timing, stock.hasMadeToOrder || itemsNeedProduction(stock.items), stock.batchMinutes);
      if (dineStart && earliestReadyAt && new Date(earliestReadyAt).getTime() > dineStart.getTime()) {
        throw new BadRequestException('No alcanzamos a tener tu pedido listo para esa hora. Elige una hora más tarde.');
      }
      const slot = createDto.scheduledStart && !dineIn
        ? assertSlotAvailable(createDto.scheduledStart, resolveScheduling(marketplaceConfig?.scheduling), {
            now: new Date(),
            earliestReadyAt,
            takenBySlotStart: await this.takenSlots(tenantId, bogotaDate(new Date(createDto.scheduledStart))),
          })
        : null;

      const orderCode = await this.generateOrderCode(tenantId);
      const order = manager.create(Order, {
        source: origin?.source ?? (createDto.source === 'MARKET' ? 'MARKET' : 'STORE'),
        externalRef: origin?.externalRef ?? null,
        tenantId,
        orderCode,
        status: OrderStatus.CONFIRMED,
        customerId: customer.customerId,
        customerName: customer.customerName,
        customerPhone: createDto.customerPhone?.trim() || null,
        customerEmail: createDto.customerEmail?.trim() || null,
        customerAddress: delivery.address,
        fulfillment: delivery.fulfillment,
        deliveryFee: delivery.deliveryFee,
        deliveryZone: delivery.zone,
        requestedPaymentType: customer.customerId && plan === 'CREDITO' ? 'CREDITO' : null,
        paymentPlan: plan,
        depositRequired: terms?.depositRequired || 0,
        amountPaid: bonoPaid,
        paymentStatus: plan
          ? computePaymentStatus({ total, depositRequired: terms?.depositRequired || 0, amountPaid: bonoPaid })
          : null,
        depositDeadline: terms?.depositDeadline || null,
        layawayDeadline: terms?.layawayDeadline || null,
        ...orderLeadColumns(stock.leadHours),
        productionBatchMinutes: stock.batchMinutes.length ? stock.batchMinutes : null,
        // Incluye la espera por los pedidos que ya están en la cola
        estimatedReadyAt: earliestReadyAt,
        scheduledStart: dineStart || slot?.start || null,
        scheduledEnd: dineStart || slot?.end || null,
        trackingToken: randomBytes(24).toString('hex'),
        deliveryLatitude: hasLocation ? createDto.deliveryLatitude : null,
        deliveryLongitude: hasLocation ? createDto.deliveryLongitude : null,
        items: [...stock.items, ...giftLines],
        notes: createDto.notes || null,
        subtotal: createDto.subtotal || 0,
        tax: createDto.tax || 0,
        discount: 0,
        total: createDto.total || 0,
        consents,
      });
      this.enterStage(order, OrderStatus.CONFIRMED, timing);
      const saved = await manager.save(order);
      // Bonos que compra (PENDIENTES hasta el pago) y bonos con los que paga
      await this.giftCardsService.createForOrder(manager, saved, { userId: customer.customerId, name: (customer.customerName || '').split(' | ')[0] });
      if (allocation.length) await this.giftCardsService.redeem(manager, saved, redeem!.customer, redeemCards, allocation);
      // Comer en el local: la reserva de mesa ligada al pedido (si la hora ya no está, no se crea nada)
      if (dineIn) {
        (saved as any).reservation = await this.dining.bookOnline(tenantId, {
          ...createDto.reservation,
          customerName: createDto.customerName,
          customerPhone: createDto.customerPhone,
          customerEmail: createDto.customerEmail || null,
          notes: createDto.notes || null,
        }, {}, { orderId: saved.id, manager, consents });
      }
      return saved;
    });
  }

  private async getMarketplaceWhatsapp(tenantId: string): Promise<string | null> {
    try {
      const authorizaUrl = process.env.AUTHORIZA_API_URL || process.env.AUTHORIZA_URL || 'http://localhost:3000';
      const response = await fetch(`${authorizaUrl}/api/contracts/tenant/${tenantId}`);
      if (response.ok) {
        const contract = await response.json();
        if (contract.marketplaceConfig?.whatsapp) {
          return contract.marketplaceConfig.whatsapp;
        }
      }
    } catch (error) {
      console.error('Error obteniendo config de marketplace:', error);
    }
    return null;
  }

  /** Best-effort: registra/actualiza al comprador de invitado como cliente
   * potencial en Authoriza (pendiente de registro), scoped al tenant de esta
   * tienda. No lanza si falla — el pedido ya se guardó igual. */
  private async registerPotentialCustomer(createDto: CreateMarketplaceOrderDto): Promise<void> {
    const authorizaUrl = process.env.AUTHORIZA_API_URL || process.env.AUTHORIZA_URL || 'http://localhost:3000';
    const res = await fetch(`${authorizaUrl}/api/potential-users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: createDto.customerEmail?.trim() || undefined,
        name: createDto.customerName,
        phone: createDto.customerPhone,
        address: createDto.customerAddress?.trim() || undefined,
        sourceApplication: 'Inout',
        sourceTenantId: createDto.tenantId,
      }),
    });
    if (!res.ok) throw new Error(`Authoriza respondió ${res.status}`);
  }

  /** Últimos datos de contacto/entrega que usó un cliente con sesión en esta
   * tienda, para precargar su siguiente pedido. */
  async findLastMarketplaceContact(tenantId: string, customerId: string) {
    const last = await this.orderRepository.findOne({
      where: { tenantId, customerId },
      order: { createdAt: 'DESC' },
    });
    if (!last) return null;
    return {
      customerName: last.customerName || null,
      customerPhone: last.customerPhone || null,
      customerAddress: last.customerAddress || null,
    };
  }

  /**
   * «Mis pedidos» de un cliente con sesión en esta tienda: los de su cuenta y
   * los que hizo como invitado con el mismo correo (el de la cuenta está
   * confirmado con un código, y a ese correo ya le llegó el enlace).
   */
  async findCustomerOrders(tenantId: string, customerId: string, email: string | null = null) {
    const accountEmail = (email || '').trim().toLowerCase();
    const orders = await this.orderRepository.find({
      where: [
        { tenantId, customerId, trackingToken: Not(IsNull()) },
        ...(accountEmail
          ? [{
              tenantId,
              customerId: IsNull(),
              trackingToken: Not(IsNull()),
              customerEmail: Raw((col) => `LOWER(${col}) = :accountEmail`, { accountEmail }),
            }]
          : []),
      ],
      order: { createdAt: 'DESC' },
      take: MAX_ACCOUNT_ORDERS,
    });
    return orders.map(customerOrderSummary);
  }

  /**
   * Unidades por fabricar de los pedidos activos, agrupadas por producto, para
   * planear los lotes de producción.
   */
  async findToManufacture(tenantId: string) {
    const orders = await this.orderRepository.find({
      where: [
        { tenantId, status: OrderStatus.CONFIRMED },
        { tenantId, status: OrderStatus.IN_PRODUCTION },
      ],
      order: { createdAt: 'ASC' },
    });

    const byProduct = new Map<string, { productId: string; productName: string; quantity: number; orders: any[] }>();
    for (const order of orders) {
      for (const item of order.items || []) {
        const qty = toManufactureOf(item as any);
        if (qty <= 0) continue;
        const entry = byProduct.get(item.productId) || { productId: item.productId, productName: item.productName, quantity: 0, orders: [] };
        entry.quantity += qty;
        entry.orders.push({
          orderId: order.id,
          orderCode: order.orderCode,
          status: order.status,
          quantity: qty,
          depositCovered: isDepositCovered({ depositRequired: Number(order.depositRequired), amountPaid: Number(order.amountPaid) }),
          estimatedReadyAt: order.estimatedReadyAt,
        });
        byProduct.set(item.productId, entry);
      }
    }
    return { data: [...byProduct.values()] };
  }

  async findAll(tenantId: string) {
    const orders = await this.orderRepository.find({
      where: { tenantId },
      order: { createdAt: 'DESC' },
    });

    return { data: orders };
  }

  async findOne(id: string, tenantId: string) {
    const order = await this.orderRepository.findOne({
      where: { id, tenantId },
    });

    if (!order) {
      throw new NotFoundException('Pedido no encontrado');
    }

    return order;
  }

  /**
   * Datos del enlace público de seguimiento de un pedido, para compartirlo con
   * el cliente desde el panel. Pedidos anteriores o creados antes de que el
   * panel generara el token lo reciben aquí la primera vez.
   */
  async getTrackingLink(id: string, tenantId: string) {
    const order = await this.findOne(id, tenantId);
    if (!order.trackingToken) {
      order.trackingToken = randomBytes(24).toString('hex');
      await this.orderRepository.update({ id: order.id, tenantId }, { trackingToken: order.trackingToken });
    }
    const config = await this.marketplaceConfigService.getConfig(tenantId);
    return { orderCode: order.orderCode, token: order.trackingToken, store: config?.slug || tenantId };
  }

  async findByStatus(tenantId: string, status: OrderStatus) {
    const orders = await this.orderRepository.find({
      where: { tenantId, status },
      order: { createdAt: 'DESC' },
    });

    return { data: orders };
  }

  async updateStatus(
    id: string,
    tenantId: string,
    newStatus: OrderStatus,
    reason?: string,
    payment: { paymentType?: 'CONTADO' | 'CREDITO'; paymentMethod?: string } = {},
    options: { system?: boolean } = {},
  ) {
    const order = await this.findOne(id, tenantId);
    const previousStatus = order.status;

    // Domicilio con Shotra: En reparto y Entregado los pone el sistema según el contrato
    if (order.shotraRequestId && !options.system
      && (newStatus === OrderStatus.OUT_FOR_DELIVERY || newStatus === OrderStatus.DELIVERED)) {
      throw new BadRequestException(
        'Este pedido se entrega con Shotra: pasa a En reparto y a Entregado automáticamente según el contrato del domiciliario.',
      );
    }

    // Toda cancelación debe quedar justificada (se valida antes de tocar stock)
    const cancellationReason = (reason || '').trim();
    if (newStatus === OrderStatus.CANCELLED && cancellationReason.length < 5) {
      throw new BadRequestException('Debes indicar el motivo de la cancelación (mínimo 5 caracteres)');
    }

    // Validar transiciones permitidas
    const allowedTransitions: Record<OrderStatus, OrderStatus[]> = {
      [OrderStatus.DRAFT]: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
      [OrderStatus.CONFIRMED]: [OrderStatus.IN_PRODUCTION, OrderStatus.CANCELLED],
      [OrderStatus.IN_PRODUCTION]: [OrderStatus.READY, OrderStatus.CANCELLED],
      // Listo → en reparto (domicilio) o entregado directo (recoge en tienda)
      [OrderStatus.READY]: [OrderStatus.OUT_FOR_DELIVERY, OrderStatus.DELIVERED, OrderStatus.CANCELLED],
      [OrderStatus.OUT_FOR_DELIVERY]: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
      [OrderStatus.DELIVERED]: [OrderStatus.INVOICED, OrderStatus.CANCELLED],
      [OrderStatus.INVOICED]: [],
      [OrderStatus.CANCELLED]: [],
    };

    const giftOnly = (order.items || []).length > 0 && (order.items || []).every(isGiftCardLine);
    const giftShortcut = giftOnly && order.status === OrderStatus.CONFIRMED && newStatus === OrderStatus.DELIVERED;
    // Nada por fabricar (reventa, productos en stock): de Confirmado (alistando) a Listo
    const readyShortcut = order.status === OrderStatus.CONFIRMED && newStatus === OrderStatus.READY && !orderNeedsProduction(order as any);
    if (!allowedTransitions[order.status]?.includes(newStatus) && !giftShortcut && !readyShortcut) {
      throw new BadRequestException(
        `No se puede cambiar el estado de ${order.status} a ${newStatus}`,
      );
    }

    // Validar que tenga items al confirmar
    if (newStatus === OrderStatus.CONFIRMED) {
      if (!order.items || order.items.length === 0) {
        throw new BadRequestException(
          'El pedido debe tener al menos un item para ser confirmado',
        );
      }

      // Reservar stock de productos al confirmar (solo aplica a pedidos
      // creados por el panel, que nacen en DRAFT; los de marketplace ya se
      // reservan en saveMarketplaceOrder() porque nacen directo en CONFIRMED).
      // Un borrador puede crearse sin stock (sirve de cotización), pero NO se
      // confirma si no hay stock disponible para todos sus ítems.
      // Los productos "bajo pedido" pueden confirmarse sin stock (quedan por fabricar).
      const stock = await this.dataSource.transaction((manager) => reserveOrderStock(manager, tenantId, order.items));
      order.items = stock.items;
      Object.assign(order, orderLeadColumns(stock.leadHours), { productionBatchMinutes: stock.batchMinutes.length ? stock.batchMinutes : null });
    }

    // Anticipo: no se fabrica ni se prepara sin el anticipo verificado (sin
    // producción, se exige al pasar directo de Confirmado a Listo)
    if ((newStatus === OrderStatus.IN_PRODUCTION || readyShortcut) && order.paymentPlan && PLANS_WITH_DEPOSIT.includes(order.paymentPlan as PaymentPlan)
      && !isDepositCovered({ depositRequired: Number(order.depositRequired), amountPaid: Number(order.amountPaid) })) {
      throw new BadRequestException(
        `Falta el anticipo verificado ($${Number(order.depositRequired).toLocaleString('es-CO')}) para iniciar la preparación.`,
      );
    }

    // Tienda con taller enlazado: al pasar a En producción se le pide al taller
    // lo que falta por fabricar (si falla, el cambio de estado no se hace)
    if (newStatus === OrderStatus.IN_PRODUCTION && !order.linkedStore && !(order.supplierOrders || []).length) {
      await this.forwardToWorkshops(order);
    }

    // Listo: lo que estaba por fabricar ya debe estar en stock (lote de producción)
    if (newStatus === OrderStatus.READY && (order.items || []).some((i) => toManufactureOf(i as any) > 0)) {
      order.items = await this.dataSource.transaction((manager) => reserveManufactured(manager, tenantId, order.items));
    }

    // Plan separe: solo se entrega pagado al 100 %
    if ((newStatus === OrderStatus.DELIVERED || newStatus === OrderStatus.OUT_FOR_DELIVERY)
      && order.paymentPlan === 'PLAN_SEPARE' && balanceDue(order) > 0) {
      throw new BadRequestException(
        `El plan separe se entrega pagado al 100 %. Saldo pendiente: $${balanceDue(order).toLocaleString('es-CO')}.`,
      );
    }

    // Liberar stock reservado si se cancela un pedido que aún no fue entregado
    // (si ya fue DELIVERED, la reserva ya se liberó al entregar — ver abajo)
    if (newStatus === OrderStatus.CANCELLED && previousStatus !== OrderStatus.DRAFT && previousStatus !== OrderStatus.DELIVERED) {
      // Solo lo reservado: lo que estaba por fabricar nunca se apartó
      const resolved = await resolveStockLines(this.dataSource.manager, tenantId, reservedLines(order.items as any), { skipMissing: true });
      await applyStockDelta(this.dataSource.manager, tenantId, resolved, { reserved: -1 });
    }

    // Cancelar un pedido ya entregado: el stock real ya salió del inventario,
    // hay que devolverlo (reversa) en vez de tocar la reserva.
    if (newStatus === OrderStatus.CANCELLED && previousStatus === OrderStatus.DELIVERED) {
      const resolved = await resolveStockLines(this.dataSource.manager, tenantId, order.items, { skipMissing: true });
      await applyStockDelta(this.dataSource.manager, tenantId, resolved, { onHand: 1 });
      if (this.lots) await this.lots.reverse(this.dataSource.manager, tenantId, 'ORDER', order.id);
      for (const line of resolved) {
        await this.inventoryMovementRepository.save(
          this.inventoryMovementRepository.create({
            strTenantId: tenantId,
            ...movementTarget(line),
            strType: 'IN',
            strReason: 'ADJUSTMENT',
            fltQuantity: line.baseQuantity,
            // Vuelve a su costo, no al precio de venta (el Kardex promedia las entradas)
            fltUnitPrice: stockUnitCost(line) || line.baseUnitPrice,
            strReferenceId: order.id,
            strNotes: `Cancelación de pedido entregado ${order.orderCode}`,
            dtmDate: new Date(),
          }),
        );
      }
    }

    // Al entregar: descuenta el stock real (sale del inventario), libera la
    // reserva y registra la salida en el Kardex — antes solo se liberaba la
    // reserva y el stock real nunca bajaba.
    if (newStatus === OrderStatus.DELIVERED) {
      const resolved = await resolveStockLines(this.dataSource.manager, tenantId, order.items, { skipMissing: true });
      // Lotes (FEFO) de los materiales que salen con el pedido
      const lineLots: (LotPick[] | null)[] = [];
      if (this.lots && (!this.modules || await this.modules.isEnabledSafe(tenantId, 'lots'))) {
        const onHand = new Map<string, number>();
        for (const line of resolved) {
          if (line.itemType !== 'material') { lineLots.push(null); continue; }
          const before = onHand.has(line.id) ? onHand.get(line.id)! : Number(line.entity?.ingQuantity) || 0;
          lineLots.push(await this.lots.allocate(this.dataSource.manager, tenantId,
            { materialId: line.id, materialName: line.entity?.strName, quantity: line.baseQuantity, onHand: before },
            { type: 'ORDER', id: order.id, code: order.orderCode, customerId: (order as any).customerId || null, customerName: (order as any).customerName || null },
            { lock: false }));
          onHand.set(line.id, before - line.baseQuantity);
        }
      }
      await applyStockDelta(this.dataSource.manager, tenantId, resolved, { onHand: -1, reserved: -1 });
      for (const [idx, line] of resolved.entries()) {
        await this.inventoryMovementRepository.save(
          this.inventoryMovementRepository.create({
            strTenantId: tenantId,
            ...movementTarget(line),
            strType: 'OUT',
            strReason: 'SALE',
            fltQuantity: line.baseQuantity,
            fltUnitPrice: line.baseUnitPrice,
            strReferenceId: order.id,
            strNotes: `Pedido ${order.orderCode}${LotsService.notes(lineLots[idx])}`.slice(0, 255),
            dtmDate: new Date(),
          }),
        );
      }
    }

    order.status = newStatus;
    this.enterStage(order, newStatus, await this.getTimingSettings(tenantId));
    if (newStatus === OrderStatus.CANCELLED) {
      const refunded = await this.dataSource.transaction((m) => this.giftCardsService.onOrderCancelled(m, order, null));
      if (refunded) {
        const row = await this.dataSource.query(
          `SELECT COALESCE(SUM(amount), 0) AS total FROM manufacturing.order_payments WHERE "orderId" = $1 AND status = 'VERIFICADO'`,
          [order.id],
        );
        order.amountPaid = Math.round((Number(row?.[0]?.total) || 0) * 100) / 100;
      }
      order.cancellationReason = cancellationReason;
      order.cancelledAt = new Date();
      // Con pagos verificados el negocio debe decidir la devolución
      if (Number(order.amountPaid) > 0) order.refundPending = true;
    }

    let invoicedProfit: SaleProfit | null = null;
    // Facturar: forma de pago. A crédito se valida el cupo y se crea la
    // cuenta por cobrar en la misma transacción que el cambio de estado.
    if (newStatus === OrderStatus.INVOICED) {
      const isCredit = payment.paymentType === 'CREDITO';
      const pending = balanceDue(order);
      if (order.paymentPlan && !isCredit && pending > 0) {
        throw new BadRequestException(
          `Registra el saldo pendiente ($${pending.toLocaleString('es-CO')}) antes de facturar, o factura el saldo a crédito.`,
        );
      }
      order.paymentType = isCredit ? 'CREDITO' : 'CONTADO';
      order.paymentMethod = isCredit ? null : (payment.paymentMethod || 'EFECTIVO');
      order.invoicedAt = new Date();
      // Ganancia del pedido: sin impuestos ni domicilio, con el costo actual de lo vendido
      const costLines = await resolveStockLines(this.dataSource.manager, tenantId, order.items || [], { skipMissing: true });
      const giftCards = (order.items || []).filter(isGiftCardLine).reduce((s, l: any) => s + (Number(l.subtotal) || 0), 0);
      invoicedProfit = computeSaleProfit(costLines, { total: order.total, tax: order.tax, deliveryFee: order.deliveryFee, giftCards });
      order.profit = invoicedProfit.profit;
      if (isCredit) {
        const saved = await this.dataSource.transaction(async (manager) => {
          await this.creditService.createReceivableForCreditSale(manager, tenantId, {
            customerId: order.customerId || null,
            customerName: (order.customerName || 'Cliente').split(' | ')[0],
            sourceType: 'ORDER',
            sourceId: order.id,
            documentCode: order.orderCode,
            // Si ya hubo anticipos/abonos, a crédito queda solo el saldo
            amount: order.paymentPlan ? pending : Number(order.total) || 0,
          });
          const out = await manager.save(order);
          // Bonos comprados a crédito: se activan al facturar
          await this.giftCardsService.activateForOrder(manager, out);
          return out;
        });
        return { message: 'Pedido facturado a crédito', order: saved, profit: invoicedProfit };
      }
    }

    const updatedOrder = await this.orderRepository.save(order);
    // Facturado: los bonos que compró este pedido quedan activos
    if (newStatus === OrderStatus.INVOICED) {
      await this.dataSource.transaction((m) => this.giftCardsService.activateForOrder(m, updatedOrder));
    }

    // Taller enlazado: el pedido de la tienda refleja el estado del taller; al
    // entregar, el stock entra a la tienda y su pedido pasa a Listo
    if (updatedOrder.linkedStore && previousStatus !== newStatus) {
      await this.syncToStore(updatedOrder).catch((e) => this.supplierLog.error(`Sincronizar ${updatedOrder.orderCode} con la tienda: ${(e as Error).message}`));
    }
    // La tienda canceló: se cancela lo que el taller aún no empezó
    if (newStatus === OrderStatus.CANCELLED && (updatedOrder.supplierOrders || []).length) {
      await this.cancelWorkshopOrders(updatedOrder, cancellationReason).catch((e) => this.supplierLog.error(`Cancelar en el taller ${updatedOrder.orderCode}: ${(e as Error).message}`));
    }

    return { message: 'Estado actualizado exitosamente', order: updatedOrder, ...(invoicedProfit ? { profit: invoicedProfit } : {}) };
  }

  // ═══════ Taller enlazado (orders/supplier-links) ═══════

  /** Listo estimado de un pedido según la cola de producción de su negocio. */
  private async workshopEstimate(tenantId: string, orderId: string): Promise<string | null> {
    try {
      const q = await this.getQueue(tenantId);
      const o = q.orders.find((x) => x.orderId === orderId);
      return o?.estimatedReadyAt ? new Date(o.estimatedReadyAt).toISOString() : null;
    } catch {
      return null;
    }
  }

  /** El cliente de la tienda ve el listo estimado más tardío de sus talleres. */
  private applySupplierEta(order: Order, refs: SupplierOrderRef[]): void {
    const pending = refs.filter((r) => !r.received && r.status !== OrderStatus.CANCELLED && r.estimatedReadyAt);
    if (!pending.length) return;
    order.estimatedReadyAt = new Date(Math.max(...pending.map((r) => new Date(r.estimatedReadyAt!).getTime())));
  }

  /**
   * Tienda → taller: crea en cada taller enlazado un pedido confirmado con lo
   * que falta por fabricar de sus productos (con talla, medidas, tela…), al
   * precio del taller. Si algo falla se deshace lo creado y se avisa.
   */
  private async forwardToWorkshops(order: Order): Promise<void> {
    const lines = (order.items || []) as any[];
    const ids = [...new Set(lines.map((l) => l?.productId).filter(Boolean))];
    if (!ids.length) return;
    let products: Product[] = [];
    try {
      products = await this.productRepository.find({
        where: { strId: In(ids), strTenantId: order.tenantId },
        select: ['strId', 'strSupplierLinkId', 'strSupplierProductId'],
      });
    } catch {
      return;
    }
    const plan = planForward(lines, products as any);
    if (!plan.size) return;

    const created: { tenantId: string; id: string }[] = [];
    const refs: SupplierOrderRef[] = [];
    try {
      for (const [linkId, wanted] of plan) {
        const link = await this.supplierLinks.activeForStore(linkId, order.tenantId);
        const workshopTenantId = link.workshopTenantId!;
        const workshopProducts = await this.productRepository.find({
          where: { strId: In(wanted.map((l) => l.workshopProductId)), strTenantId: workshopTenantId },
        });
        const byId = new Map(workshopProducts.map((p) => [p.strId, p]));
        const items = wanted.map((l) => {
          const wp = byId.get(l.workshopProductId);
          if (!wp) {
            throw new BadRequestException(`El producto que prepara "${l.storeProductName}" ya no existe en ${link.workshopName || 'el negocio enlazado'}. Revisa el enlace del producto.`);
          }
          const price = Number(wp.fltPrice) || 0;
          return {
            productId: wp.strId, productName: wp.strName, itemType: 'product', quantity: l.quantity,
            unitPrice: price, subtotal: price * l.quantity, ...(l.custom ? { custom: l.custom } : {}),
          };
        });
        const storeName = link.storeName || (await this.supplierLinks.businessName(order.tenantId));
        const res = await this.create({
          customerName: `${storeName} (tienda enlazada)`,
          items,
          notes: `Pedido de la tienda enlazada ${storeName} · ${order.orderCode}. Se entrega a la tienda.`,
          subtotal: items.reduce((s, i) => s + i.subtotal, 0),
          discount: 0,
        } as any, workshopTenantId);
        const draft = res.order;
        created.push({ tenantId: workshopTenantId, id: draft.id });
        draft.source = 'SUPPLIER';
        draft.linkedStore = { linkId, storeTenantId: order.tenantId, storeName, orderId: order.id, orderCode: order.orderCode };
        await this.orderRepository.save(draft);
        // Confirmado en el taller: reserva lo que tenga y deja por fabricar el resto
        const confirmed = (await this.updateStatus(draft.id, workshopTenantId, OrderStatus.CONFIRMED)).order;
        refs.push({
          linkId,
          workshopTenantId,
          workshopName: link.workshopName || 'Negocio enlazado',
          orderId: confirmed.id,
          orderCode: confirmed.orderCode,
          status: confirmed.status,
          estimatedReadyAt: await this.workshopEstimate(workshopTenantId, confirmed.id),
          lines: wanted.map((l, i) => ({ storeProductId: l.storeProductId, quantity: l.quantity, unitCost: items[i].unitPrice })),
          received: false,
        });
      }
    } catch (e) {
      for (const c of created) await this.orderRepository.delete({ id: c.id, tenantId: c.tenantId }).catch(() => undefined);
      if (e instanceof HttpException) throw e;
      throw new BadRequestException(`No se pudo enviar el pedido al negocio enlazado: ${(e as Error).message}`);
    }
    order.supplierOrders = refs as any;
    this.applySupplierEta(order, refs);
  }

  /**
   * Taller → tienda: el pedido de la tienda refleja el estado y el listo
   * estimado del taller. Al entregarlo el taller, entra el stock a la tienda
   * (lote al precio del taller, sin descontar materiales) y, si ya llegó todo,
   * el pedido de la tienda pasa a Listo.
   */
  private async syncToStore(workshopOrder: Order): Promise<void> {
    const link = workshopOrder.linkedStore;
    if (!link) return;
    const store = await this.orderRepository.findOne({ where: { id: link.orderId, tenantId: link.storeTenantId } });
    if (!store) return;
    const refs = ((store.supplierOrders || []) as SupplierOrderRef[]).map((r) => ({ ...r }));
    const ref = refs.find((r) => r.orderId === workshopOrder.id);
    if (!ref) return;
    ref.status = workshopOrder.status;
    ref.estimatedReadyAt = (await this.workshopEstimate(workshopOrder.tenantId, workshopOrder.id)) ?? ref.estimatedReadyAt;
    if (workshopOrder.status === OrderStatus.CANCELLED) ref.cancellationReason = workshopOrder.cancellationReason || null;
    let receivedNow = false;
    if (workshopOrder.status === OrderStatus.DELIVERED && !ref.received) {
      for (const l of ref.lines) {
        await this.productsService.createProduction(
          { productId: l.storeProductId, date: new Date(), quantity: l.quantity },
          link.storeTenantId,
          { fixedUnitCost: Number(l.unitCost) || 0, skipIngredients: true },
        );
      }
      ref.received = true;
      receivedNow = true;
    }
    store.supplierOrders = refs as any;
    this.applySupplierEta(store, refs);
    await this.orderRepository.save(store);
    if (receivedNow && allReceived(refs) && store.status === OrderStatus.IN_PRODUCTION) {
      await this.updateStatus(store.id, store.tenantId, OrderStatus.READY, undefined, {}, { system: true });
    }
  }

  /** La tienda canceló: el taller cancela lo que no ha empezado; si ya empezó, queda una nota. */
  private async cancelWorkshopOrders(store: Order, reason: string): Promise<void> {
    for (const ref of (store.supplierOrders || []) as SupplierOrderRef[]) {
      const w = await this.orderRepository.findOne({ where: { id: ref.orderId, tenantId: ref.workshopTenantId } });
      if (!w || w.status === OrderStatus.CANCELLED) continue;
      if (WORKSHOP_NOT_STARTED.includes(w.status)) {
        await this.updateStatus(w.id, w.tenantId, OrderStatus.CANCELLED, `El negocio enlazado canceló su pedido ${store.orderCode}: ${reason}`.slice(0, 480), {}, { system: true });
      } else {
        w.notes = `${w.notes || ''}\n⚠ El negocio enlazado canceló su pedido ${store.orderCode} (${reason}). Coordina con él este producto.`.trim();
        await this.orderRepository.save(w);
      }
    }
  }

  async update(id: string, tenantId: string, updateDto: Partial<CreateOrderDto>) {
    const order = await this.findOne(id, tenantId);

    if (order.status !== OrderStatus.DRAFT) {
      throw new BadRequestException(
        'Solo se pueden editar pedidos en estado DRAFT',
      );
    }

    const { scheduledStart, allowSlotOverride, ...rest } = updateDto;
    if (rest.items) {
      rest.items = (await this.pricingService.priceLines(tenantId, rest.items, 'POS', 'SUGGEST')).items;
      rest.items = await expandComboLines(this.dataSource.manager, tenantId, rest.items);
    }
    Object.assign(order, {
      ...rest,
      deliveryDate: rest.deliveryDate ? new Date(rest.deliveryDate) : order.deliveryDate,
    });
    // Pedido del panel con valores nuevos: el impuesto sale del período activo
    if (order.source === 'PANEL' && ['subtotal', 'tax', 'total', 'discount'].some((k) => k in rest)) {
      const subtotal = Number(order.subtotal) || 0;
      order.tax = taxOn(subtotal, await this.businessParamsService.getParams(tenantId));
      order.total = subtotal + order.tax - (Number(order.discount) || 0);
    }

    // Franja: null/'' la quita; una hora nueva se valida como al crear
    if (scheduledStart === null || scheduledStart === '') {
      order.scheduledStart = null;
      order.scheduledEnd = null;
    } else if (scheduledStart && new Date(scheduledStart).getTime() !== new Date(order.scheduledStart || 0).getTime()) {
      const slot = await this.resolvePanelSchedule(tenantId, scheduledStart, order.items || [], !!allowSlotOverride, order.id);
      order.scheduledStart = slot.start;
      order.scheduledEnd = slot.end;
      order.deliveryDate = new Date(`${bogotaDate(slot.start)}T12:00:00-05:00`);
    }

    const updatedOrder = await this.orderRepository.save(order);
    return { message: 'Pedido actualizado exitosamente', order: updatedOrder };
  }

  async remove(id: string, tenantId: string) {
    const order = await this.findOne(id, tenantId);

    if (order.status !== OrderStatus.DRAFT) {
      throw new BadRequestException(
        'Solo se pueden eliminar pedidos en estado DRAFT',
      );
    }

    await this.orderRepository.remove(order);
    return { message: 'Pedido eliminado exitosamente' };
  }

  async getStats(tenantId: string) {
    const orders = await this.orderRepository.find({
      where: { tenantId },
    });

    const stats = {
      total: orders.length,
      [OrderStatus.DRAFT]: 0,
      [OrderStatus.CONFIRMED]: 0,
      [OrderStatus.IN_PRODUCTION]: 0,
      [OrderStatus.READY]: 0,
      [OrderStatus.OUT_FOR_DELIVERY]: 0,
      [OrderStatus.DELIVERED]: 0,
      [OrderStatus.INVOICED]: 0,
      [OrderStatus.CANCELLED]: 0,
    };

    orders.forEach((order) => {
      stats[order.status]++;
    });

    return stats;
  }
}
