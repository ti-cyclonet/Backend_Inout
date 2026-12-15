import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Order, OrderStatus } from './entities/order.entity';
import { CashService } from '../cash/cash.service';
import { OrderPayment, PAYMENT_METHODS } from './entities/order-payment.entity';
import { balanceDue, computePaymentStatus } from './payment-plans';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { orderNeedsProduction, toManufactureOf } from '../common/order-stock';
import { MarketplaceConfigService } from '../marketplace-config/marketplace-config.service';
import { OrdersService } from './orders.service';
import { resolvePaymentOptions } from './payment-plans';
import { TenantBrandingService } from '../tenant-branding/tenant-branding.service';
import { logoVariant } from '../tenant-branding/logo-url';
import { resolveThanksMessages } from './thanks-messages';
import { resolveDeliveryOptions } from './delivery-options';
import { GiftCardsService } from './gift-cards/gift-cards.service';
import { DiningService } from '../dining/dining.service';
import { PaymentReferencesService } from '../payment-references/payment-references.service';
import { REFERENCE_REQUIRED_MESSAGE, normalizeReference } from '../payment-references/payment-reference';

/** Medio de los pagos que confirma la pasarela (no se elige a mano). */
export const ONLINE_PAYMENT_METHOD = 'MERCADOPAGO';

const round2 = (n: number) => Math.round(n * 100) / 100;
/** "$22.806": pesos enteros, como los muestra el frontend. */
const cop = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;

/**
 * Los montos se muestran redondeados al peso: si el pago supera el saldo por
 * menos de $1 (p. ej. $22.806 sobre un saldo de $22.805,80) se toma el saldo.
 */
function fitToBalance(amount: number, balance: number): number {
  return amount > balance && amount - balance < 1 ? balance : amount;
}
const VOUCHER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VOUCHER_MAX_BYTES = 5 * 1024 * 1024;

export interface PaymentInput {
  amount: number;
  method: string;
  reference?: string;
  notes?: string;
  /** Medio configurado por el negocio (solo en los pagos que registra el negocio). */
  paymentMethodId?: string;
}

/**
 * Pagos de pedidos: comprobantes que sube el cliente desde el MarketPlace
 * (quedan por verificar) y pagos que registra el negocio (ya verificados).
 * orders.amountPaid / paymentStatus se recalculan SIEMPRE desde esta tabla.
 */
@Injectable()
export class OrderPaymentsService {
  constructor(
    @InjectRepository(OrderPayment) private readonly paymentRepository: Repository<OrderPayment>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cloudinaryService: CloudinaryService,
    private readonly marketplaceConfigService: MarketplaceConfigService,
    private readonly ordersService: OrdersService,
    private readonly brandingService: TenantBrandingService,
    private readonly giftCardsService: GiftCardsService,
    private readonly dining: DiningService,
    private readonly refs: PaymentReferencesService,
    private readonly cash: CashService,
  ) {}

  /**
   * Para la ventana de agradecimiento del pedido entregado: logo de la tienda
   * e imágenes de lo que compró (combo: su foto; producto/material: su primera
   * imagen), sin repetir y máximo 4.
   */
  private async thanksFor(order: Order) {
    const items: any[] = Array.isArray(order.items) ? order.items : [];
    const images: string[] = [];
    const add = (url?: string | null) => { if (url && !images.includes(url) && images.length < 4) images.push(url); };

    const comboIds = [...new Set(items.map((i) => i.combo?.comboId).filter(Boolean))];
    if (comboIds.length) {
      const rows = await this.dataSource.query(
        `SELECT "strImageUrl" FROM manufacturing.combos WHERE "strId" = ANY($1::uuid[]) AND "strTenantId" = $2`,
        [comboIds, order.tenantId],
      ).catch(() => []);
      rows.forEach((r: any) => add(logoVariant(r.strImageUrl, 'web')));
    }
    const typeOf: Record<string, string> = { product: 'product', material: 'material', material_t: 'material-t' };
    for (const i of items) {
      if (images.length >= 4) break;
      if (i.combo || !i.productId) continue;
      const entityType = typeOf[i.itemType || 'product'];
      if (!entityType) continue;
      const row = await this.dataSource.query(
        `SELECT "strImageUrl" FROM manufacturing.images WHERE "strEntityId" = $1 AND "strEntityType" = $2 AND "strStatus" = 'active' ORDER BY "dtmCreationDate" ASC LIMIT 1`,
        [i.productId, entityType],
      ).catch(() => []);
      add(row[0]?.strImageUrl || null);
    }
    const branding = await this.brandingService.get(order.tenantId).catch(() => null);
    return { storeLogoUrl: branding?.logoWebUrl || null, images };
  }

  async listForOrder(tenantId: string, orderId: string) {
    return this.paymentRepository.find({ where: { tenantId, orderId }, order: { createdAt: 'DESC' } });
  }

  /** Pago registrado por el negocio (efectivo en tienda, transferencia ya confirmada…). */
  async registerByBusiness(tenantId: string, actorId: string, orderId: string, input: PaymentInput) {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, { id: orderId, tenantId });
      const amount = this.validateInput(order, input);
      // Medio configurado (valida que esté activo y el n° de aprobación si lo pide)
      const resolved = await this.cash.resolvePayment(tenantId, input.method, input.paymentMethodId, input.reference, manager);
      await this.refs.assertUnused(tenantId, resolved.reference || undefined, [], manager);
      const payment = await manager.save(manager.create(OrderPayment, {
        tenantId,
        orderId,
        amount,
        method: resolved.kind as any,
        paymentMethodId: resolved.methodId,
        // Cobrado en el local: queda en la caja abierta de quien lo registra
        cashSessionId: await this.cash.resolveSessionId(tenantId, actorId, manager),
        reference: resolved.reference?.slice(0, 100) || null,
        notes: input.notes?.trim().slice(0, 1000) || null,
        source: 'NEGOCIO',
        status: 'VERIFICADO',
        verifiedBy: actorId,
        verifiedAt: new Date(),
      }));
      const updated = await this.recalculate(manager, order);
      return { payment, order: updated };
    });
  }

  /** Comprobante subido por el comprador desde su enlace de seguimiento. */
  async submitByCustomer(trackingToken: string, input: PaymentInput, file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Adjunta la foto del comprobante de pago.');
    if (!VOUCHER_TYPES.includes(file.mimetype) || file.size > VOUCHER_MAX_BYTES) {
      throw new BadRequestException('El comprobante debe ser una imagen JPG, PNG o WEBP de máximo 5 MB.');
    }

    const order = await this.findByToken(trackingToken);
    const amount = this.validateInput(order, input);
    // No se aceptan más comprobantes pendientes que el saldo
    const pending = await this.paymentRepository.find({ where: { orderId: order.id, status: 'PENDIENTE_VERIFICACION' } });
    const pendingTotal = pending.reduce((s, p) => s + Number(p.amount), 0);
    if (round2(amount + pendingTotal) > balanceDue(order) + 0.99) {
      throw new BadRequestException('Ya hay comprobantes por verificar que cubren el saldo del pedido.');
    }

    // Un mismo comprobante no se usa en dos pagos
    if (!normalizeReference(input.reference)) throw new BadRequestException(REFERENCE_REQUIRED_MESSAGE);
    await this.refs.assertUnused(order.tenantId, input.reference);
    const uploaded = await this.cloudinaryService.uploadImageFromBuffer(file.buffer, 'inout/payment-vouchers', order.tenantId);
    return this.paymentRepository.save(this.paymentRepository.create({
      tenantId: order.tenantId,
      orderId: order.id,
      amount,
      method: input.method as any,
      reference: input.reference?.trim().slice(0, 100) || null,
      voucherUrl: uploaded.secure_url,
      source: 'CLIENTE',
      status: 'PENDIENTE_VERIFICACION',
    }));
  }

  /** El negocio verifica o rechaza un comprobante del cliente. */
  async review(
    tenantId: string,
    actorId: string,
    orderId: string,
    paymentId: string,
    action: 'VERIFY' | 'REJECT',
    reason?: string,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, { id: orderId, tenantId });
      const payment = await manager.findOne(OrderPayment, { where: { id: paymentId, orderId, tenantId } });
      if (!payment) throw new NotFoundException('Pago no encontrado');
      if (payment.status !== 'PENDIENTE_VERIFICACION') {
        throw new BadRequestException('Este pago ya fue revisado.');
      }

      if (action === 'REJECT') {
        const rejectReason = (reason || '').trim();
        if (rejectReason.length < 5) throw new BadRequestException('Indica el motivo del rechazo (mínimo 5 caracteres).');
        payment.status = 'RECHAZADO';
        payment.rejectReason = rejectReason;
      } else {
        this.assertOrderAcceptsPayments(order);
        const fitted = fitToBalance(round2(Number(payment.amount)), balanceDue(order));
        if (fitted > balanceDue(order)) {
          throw new BadRequestException(`El pago supera el saldo pendiente (${cop(balanceDue(order))}).`);
        }
        payment.amount = fitted;
        payment.status = 'VERIFICADO';
      }
      payment.verifiedBy = actorId;
      payment.verifiedAt = new Date();
      await manager.save(payment);

      const updated = await this.recalculate(manager, order);
      return { payment, order: updated };
    });
  }

  /** Vista pública del pedido para su enlace de seguimiento (sin datos internos). */
  async track(trackingToken: string) {
    const order = await this.findByToken(trackingToken);
    const payments = await this.paymentRepository.find({ where: { orderId: order.id }, order: { createdAt: 'DESC' } });
    const config = await this.marketplaceConfigService.getConfig(order.tenantId);
    const delivery = await this.ordersService.estimateDelivery(order).catch(() => null);
    const thanksMessages = resolveThanksMessages(config?.thanksMessages);
    const delivered = order.status === OrderStatus.DELIVERED || order.status === OrderStatus.INVOICED;
    return {
      tenantId: order.tenantId,
      /** Entrega estimada (en vivo): franja programada o cálculo por etapa/cola. */
      estimatedDelivery: delivery,
      /** Hora del servidor, para mostrar "actualizado hace…". */
      serverTime: new Date(),
      storeSlug: config?.slug || null,
      orderCode: order.orderCode,
      status: order.status,
      createdAt: order.createdAt,
      customerName: (order.customerName || '').split(' | ')[0],
      items: (order.items || []).map((i: any) => ({
        productName: i.productName,
        quantity: i.quantity,
        ...(i.itemType === 'gift_card' ? { itemType: 'gift_card' } : {}),
        ...(Array.isArray(i.choices) && i.choices.length ? { choices: i.choices } : {}),
        // Condiciones de compra de la prenda (talla, medidas, tela, color…)
        ...(i.custom && typeof i.custom === 'object' ? { custom: i.custom } : {}),
        subtotal: i.subtotal,
        toManufacture: toManufactureOf(i as any),
        // Solo lo necesario para mostrar el combo agrupado y la promoción
        ...(i.combo ? {
          combo: {
            groupId: i.combo.groupId,
            comboName: i.combo.comboName,
            comboQuantity: i.combo.comboQuantity,
            comboUnitPrice: i.combo.comboUnitPrice,
            ...(i.combo.promotion ? { promotion: { name: i.combo.promotion.name } } : {}),
          },
        } : {}),
        ...(i.promotion ? { promotion: { name: i.promotion.name } } : {}),
      })),
      total: Number(order.total),
      /** Entrega: a domicilio (con su valor) o recoger en el local (con su dirección). */
      fulfillment: order.fulfillment || null,
      deliveryFee: Number(order.deliveryFee) || 0,
      deliveryZone: order.fulfillment === 'DELIVERY' ? order.deliveryZone || null : null,
      // false = nada por fabricar: el seguimiento no muestra "En preparación"
      needsProduction: orderNeedsProduction(order as any),
      pickupAddress: order.fulfillment === 'PICKUP' ? resolveDeliveryOptions(config?.deliveryOptions).pickupAddress || null : null,
      pickupNotes: order.fulfillment === 'PICKUP' ? resolveDeliveryOptions(config?.deliveryOptions).pickupNotes || null : null,
      /** Comer en el local: la reserva de mesa del pedido. */
      reservation: order.fulfillment === 'DINE_IN' ? await this.dining.publicForOrder(order.tenantId, order.id).catch(() => null) : null,
      paymentPlan: order.paymentPlan,
      paymentStatus: order.paymentStatus,
      depositRequired: Number(order.depositRequired),
      amountPaid: Number(order.amountPaid),
      balanceDue: balanceDue(order),
      depositDeadline: order.depositDeadline,
      layawayDeadline: order.layawayDeadline,
      estimatedReadyAt: order.estimatedReadyAt,
      scheduledStart: order.scheduledStart,
      scheduledEnd: order.scheduledEnd,
      /** Datos de pago de la tienda (cuentas, Nequi…) para consignar. */
      paymentInstructions: resolvePaymentOptions(config?.paymentOptions).instructions,
      /** Pedido entregado: datos para la ventana de agradecimiento al cliente. */
      // Agradecimiento al entregar (la tienda puede apagarlo o cambiar sus textos)
      thanks: delivered && thanksMessages.enabled
        ? { ...(await this.thanksFor(order)), brandColor: config?.brandColor || null, messages: thanksMessages }
        : null,
      /** Bonos de regalo que compró este pedido (el código, solo cuando está activo). */
      giftCards: await this.giftCardsService.forPurchaseOrder(order.id),
      payments: payments.map((p) => ({
        amount: Number(p.amount),
        method: p.method,
        status: p.status,
        rejectReason: p.rejectReason,
        createdAt: p.createdAt,
      })),
    };
  }

  /**
   * Pago en línea aprobado por la pasarela (Mercado Pago): entra ya verificado.
   * Idempotente por la referencia del pago en la pasarela (las notificaciones
   * pueden llegar varias veces). Si supera el saldo (p. ej. dos pagos casi al
   * mismo tiempo) igual se registra, con una nota para que el negocio lo revise.
   */
  async registerOnlinePayment(input: { tenantId: string; orderId: string; amount: number; providerReference: string; notes?: string }) {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, { id: input.orderId, tenantId: input.tenantId });
      const existing = await manager.findOne(OrderPayment, { where: { orderId: order.id, reference: input.providerReference } });
      if (existing) return { payment: existing, order, duplicated: true };
      const amount = round2(Number(input.amount));
      const due = balanceDue(order);
      const overpaid = amount - due >= 1;
      const payment = await manager.save(manager.create(OrderPayment, {
        tenantId: order.tenantId,
        orderId: order.id,
        amount,
        method: ONLINE_PAYMENT_METHOD as any,
        reference: input.providerReference.slice(0, 100),
        voucherUrl: null,
        source: 'CLIENTE',
        status: 'VERIFICADO',
        notes: [input.notes, overpaid ? `Pago en línea mayor que el saldo (${cop(due)}): revisa si hay que devolver la diferencia.` : null].filter(Boolean).join(' ') || null,
        verifiedBy: 'mercadopago',
        verifiedAt: new Date(),
      }));
      const updated = await this.recalculate(manager, order);
      return { payment, order: updated, duplicated: false };
    });
  }

  /** Suma lo VERIFICADO y actualiza amountPaid / paymentStatus del pedido. */
  async recalculate(manager: EntityManager, order: Order): Promise<Order> {
    const row = await manager
      .createQueryBuilder(OrderPayment, 'p')
      .select('COALESCE(SUM(p.amount), 0)', 'total')
      .where('p.orderId = :orderId AND p.status = :status', { orderId: order.id, status: 'VERIFICADO' })
      .getRawOne<{ total: string }>();
    order.amountPaid = round2(Number(row?.total) || 0);
    if (order.paymentPlan) {
      order.paymentStatus = computePaymentStatus({
        total: Number(order.total),
        depositRequired: Number(order.depositRequired),
        amountPaid: order.amountPaid,
      });
    }
    const saved = await manager.save(order);
    // Pago completo: los bonos de regalo que compró este pedido quedan activos
    if (saved.paymentStatus === 'PAGADO') await this.giftCardsService.activateForOrder(manager, saved);
    return saved;
  }

  private async findByToken(trackingToken: string): Promise<Order> {
    if (!trackingToken || trackingToken.length < 20) throw new NotFoundException('Pedido no encontrado');
    const order = await this.dataSource.getRepository(Order).findOne({ where: { trackingToken } });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    return order;
  }

  private async lockOrder(manager: EntityManager, where: { id: string; tenantId: string }): Promise<Order> {
    const order = await manager.findOne(Order, { where, lock: { mode: 'pessimistic_write' } });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    return order;
  }

  private assertOrderAcceptsPayments(order: Order) {
    if (order.status === OrderStatus.CANCELLED) throw new BadRequestException('El pedido está cancelado.');
    if (order.status === OrderStatus.INVOICED) throw new BadRequestException('El pedido ya fue facturado.');
    if (order.paymentPlan === 'CREDITO') {
      throw new BadRequestException('Este pedido es a crédito: los abonos se registran en Cartera.');
    }
  }

  private validateInput(order: Order, input: PaymentInput): number {
    this.assertOrderAcceptsPayments(order);
    const raw = round2(Number(input?.amount));
    if (!Number.isFinite(raw) || raw <= 0) throw new BadRequestException('El valor del pago debe ser mayor a cero.');
    if (!PAYMENT_METHODS.includes(input?.method as any)) throw new BadRequestException('Medio de pago no válido.');
    const amount = fitToBalance(raw, balanceDue(order));
    if (amount > balanceDue(order)) {
      throw new BadRequestException(`El pago supera el saldo pendiente (${cop(balanceDue(order))}).`);
    }
    return amount;
  }
}
