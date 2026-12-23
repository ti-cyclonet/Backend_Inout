import { WithholdingsService } from '../withholdings/withholdings.service';
import { withheldTotal } from '../withholdings/withholdings.rules';
import { Optional, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { LoyaltyService, SaleLoyalty } from '../loyalty/loyalty.service';
import { BusinessModulesService } from '../business-modules/business-modules.service';
import { PriceListsService } from '../price-lists/price-lists.service';
import { LotsService } from '../lots/lots.service';
import { LotPick } from '../lots/fefo';
import { BUSINESS_GOAL, goalMonths, reportForViewer, reportRange, sellerReport, sellerSettingError } from './seller-report';
import { SellerSetting } from './entities/seller-setting.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In, IsNull } from 'typeorm';
import { Sale } from './entities/sale.entity';
import { Product } from '../products/entities/product.entity';
import { CompositionTwo } from '../products/entities/composition-two.entity';
import { CompositionThree } from '../products/entities/composition-three.entity';
import { InventoryMovement } from '../inventory-movements/entities/inventory-movement.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { CreateSaleDto } from './dto/create-sale.dto';
import { BusinessParamsService, taxOn } from '../config/business-params.service';
import { EinvoicingService } from '../einvoicing/einvoicing.service';
import { addDays, CreditService, todayCo } from '../credit/credit.service';
import { applyStockDelta, assertStockAvailable, currentUnitCost, movementTarget, ResolvedStockLine, StockLine } from '../common/stock-availability';
import { expandComboLines } from '../combos/combo-lines';
import { PricingService } from '../promotions/pricing.service';
import { computeSaleProfit } from '../common/sale-profit';
import { MIXED_METHOD, POINTS_METHOD, SalePaymentPart, normalizeSplitPayments } from './split-payments';
import { CashService, ResolvedPayment } from '../cash/cash.service';

@Injectable()
export class SalesService {
  constructor(
    @InjectRepository(Sale)
    private saleRepository: Repository<Sale>,
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(CompositionTwo)
    private compositionTwoRepository: Repository<CompositionTwo>,
    @InjectRepository(CompositionThree)
    private compositionThreeRepository: Repository<CompositionThree>,
    @InjectRepository(InventoryMovement)
    private inventoryMovementRepository: Repository<InventoryMovement>,
    @InjectRepository(Order)
    private orderRepository: Repository<Order>,
    private dataSource: DataSource,
    private businessParamsService: BusinessParamsService,
    private creditService: CreditService,
    private pricingService: PricingService,
    private cashService: CashService,
    @InjectRepository(SellerSetting)
    private sellerSettingRepository: Repository<SellerSetting>,
    @Optional() private einvoicing?: EinvoicingService,
    @Optional() private loyalty?: LoyaltyService,
    @Optional() private lots?: LotsService,
    @Optional() private modules?: BusinessModulesService,
    @Optional() private priceLists?: PriceListsService,
    @Optional() private withholdingsSvc?: WithholdingsService,
  ) {}

  private async generateInvoiceCode(tenantId: string): Promise<string> {
    const prefix = await this.getContractPrefix(tenantId);
    
    const lastSale = await this.saleRepository
      .createQueryBuilder('sale')
      .where('sale.strTenantId = :tenantId', { tenantId })
      .andWhere('sale.strInvoiceCode IS NOT NULL')
      .andWhere('sale.strInvoiceCode LIKE :pattern', { pattern: `${prefix}-F-%` })
      .orderBy('sale.strInvoiceCode', 'DESC')
      .getOne();

    let nextNumber = 1;
    if (lastSale?.strInvoiceCode) {
      const lastNumber = parseInt(lastSale.strInvoiceCode.split('-')[2]);
      nextNumber = lastNumber + 1;
    }

    return `${prefix}-F-${nextNumber.toString().padStart(5, '0')}`;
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

  /**
   * Fecha de la venta (AAAA-MM-DD): se puede registrar una venta de días
   * anteriores, hasta MAX_BACKDATE_DAYS atrás. Una fecha futura se toma como
   * hoy (las versiones anteriores de la app mandaban el día en UTC, que en la
   * noche de Colombia ya es mañana).
   */
  private saleDay(dtmDate: string): string {
    const today = todayCo();
    const day = String(dtmDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return today;
    if (day < addDays(today, -SalesService.MAX_BACKDATE_DAYS)) {
      throw new BadRequestException(`La fecha de la venta no puede ser de hace más de ${SalesService.MAX_BACKDATE_DAYS} días.`);
    }
    return day;
  }

  static readonly MAX_BACKDATE_DAYS = 60;

  /** `userId`: quien registra la venta (la venta queda en su caja abierta). */
  async create(createDto: CreateSaleDto, tenantId: string, userId?: string | null, userEmail?: string | null) {
    createDto.dtmDate = this.saleDay(createDto.dtmDate);
    // Funciones de mi negocio que cambian la venta (apagadas: no se aplican)
    const [lotsOn, loyaltyOn, sellersOn, priceListsOn, withholdingsOn] = this.modules
      ? await Promise.all((['lots', 'loyalty', 'sellers', 'priceLists', 'withholdings'] as const).map((k) => this.modules!.isEnabledSafe(tenantId, k)))
      : [true, true, true, true, true];
    if (createDto.withholdingConceptIds?.length) {
      if (!withholdingsOn || !this.withholdingsSvc) throw new BadRequestException('Las retenciones están desactivadas en tu negocio. Actívalas en Configuración › Funciones de mi negocio.');
      if (createDto.paymentType === 'CREDITO') throw new BadRequestException('Las retenciones del cliente se registran en ventas de contado.');
    }
    if (!sellersOn) { createDto.sellerId = undefined; createDto.sellerName = undefined; }
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const { strProductId, dtmDate, fltQuantity, fltUnitPrice, customerName } = createDto;

      // Precio normal + mejor promoción vigente (si el usuario escribió otro
      // precio se respeta y la promoción no se marca como aplicada)
      // Lista de precios y descuento del cliente (si la función está activa)
      const customer = priceListsOn && this.priceLists && createDto.customerId
        ? await this.priceLists.pricingFor(tenantId, createDto.customerId, queryRunner.manager)
        : null;
      const priced = await this.pricingService.priceLines(tenantId, createDto.items, 'POS', 'SUGGEST', { manager: queryRunner.manager, customer });
      createDto.items = priced.items;
      // Combos virtuales: se venden como sus componentes, con el precio del
      // combo prorrateado entre ellos
      createDto.items = await expandComboLines(queryRunner.manager, tenantId, createDto.items);

      // La venta puede traer varios ítems (items[]); antes solo se validaba y
      // descontaba el primero (strProductId/fltQuantity) y el resto salía sin
      // control de stock. Si items[] no trae productId (clientes viejos), se
      // conserva el comportamiento de un solo producto.
      // itemType distingue productos de materiales de reventa (default: product).
      const itemLines: StockLine[] = Array.isArray(createDto.items)
        ? createDto.items
            .filter((i: any) => i?.productId)
            .map((i: any) => ({
              productId: i.productId,
              itemType: i.itemType,
              quantity: Number(i.quantity) || 0,
              productName: i.productName || i.product,
              unitPrice: Number(i.unitPrice) || 0,
            }))
        : [];
      const lines = itemLines.length > 0
        ? itemLines
        : [{ productId: strProductId, quantity: Number(fltQuantity) || 0, unitPrice: Number(fltUnitPrice) || 0 }];

      if (lines.some((l) => l.quantity <= 0)) {
        throw new BadRequestException('La cantidad de cada producto debe ser mayor a cero');
      }

      // Valida contra el stock DISPONIBLE (descontando lo reservado por
      // pedidos confirmados) y bloquea las filas hasta el commit.
      const resolved = await assertStockAvailable(queryRunner.manager, tenantId, lines);

      // Obtener parámetros de negocio del período activo
      const params = await this.businessParamsService.getParams(tenantId);

      // Subtotal; el IVA/INC sale siempre de los parámetros del período activo
      // (sin parámetro no hay impuesto), nunca del valor que mande el cliente
      let subtotal = createDto.subtotal || parseFloat(fltQuantity.toString()) * parseFloat(fltUnitPrice.toString());
      const tax = taxOn(subtotal, params);
      let total: number;

      // Descuento: si el cliente envía uno manual, validarlo contra el máximo
      // permitido; si no envía nada, aplicar automáticamente el % de descuento
      // configurado para el periodo activo (PORCENTAJE_DESCUENTO).
      // Con promociones aplicadas, el tope (PORCENTAJE_DESCUENTO_MAX) cubre la
      // suma de promociones + descuento, sobre el precio normal.
      const promoDiscount = priced.promoDiscount;
      const listBase = promoDiscount > 0 ? priced.listSubtotal : subtotal;
      let discount = createDto.discount;
      if (discount) {
        const discountPercent = ((discount + promoDiscount) / listBase) * 100;
        if (discountPercent > params.PORCENTAJE_DESCUENTO_MAX) {
          throw new BadRequestException(
            promoDiscount > 0
              ? `El descuento más las promociones (${discountPercent.toFixed(1)}%) excede el máximo permitido (${params.PORCENTAJE_DESCUENTO_MAX}%)`
              : `El descuento (${discountPercent.toFixed(1)}%) excede el máximo permitido (${params.PORCENTAJE_DESCUENTO_MAX}%)`
          );
        }
      } else {
        discount = await this.businessParamsService.calculateAutoDiscount(tenantId, subtotal);
        if (promoDiscount > 0) {
          const room = Math.max(0, (listBase * Number(params.PORCENTAJE_DESCUENTO_MAX ?? 100)) / 100 - promoDiscount);
          discount = Math.round(Math.min(discount, room) * 100) / 100;
        }
      }

      total = subtotal + tax - discount;

      const invoiceCode = await this.generateInvoiceCode(tenantId);
      // Ganancia de la venta (con el costo de lo vendido en este momento)
      const profit = computeSaleProfit(resolved, { total, tax });

      // Puntos de fidelización: parte del pago de contado (con el saldo bloqueado)
      let redeem: { points: number; value: number } | null = null;
      if (createDto.redeemPoints) {
        if (createDto.paymentType === 'CREDITO') throw new BadRequestException('Los puntos se redimen solo en ventas de contado.');
        if (!this.loyalty || !loyaltyOn) throw new BadRequestException('El programa de puntos no está disponible.');
        redeem = await this.loyalty.prepareRedemption(queryRunner.manager, tenantId, createDto.customerId, createDto.redeemPoints, total);
      }
      // Retenciones que practica el cliente: se recibe el total menos ellas
      const withholdings = createDto.withholdingConceptIds?.length && this.withholdingsSvc
        ? await this.withholdingsSvc.resolve(queryRunner.manager, tenantId, createDto.withholdingConceptIds, 'VENTAS', {
          taxable: Math.round((total - (tax || 0)) * 100) / 100, tax: tax || 0,
        }, params)
        : [];
      const withheld = withheldTotal(withholdings);
      const rest = Math.round((total - (redeem?.value || 0) - withheld) * 100) / 100;
      if (rest < -0.005) throw new BadRequestException('Las retenciones y los puntos superan el total de la venta.');

      // Medios configurados por el negocio: se validan y mandan su tipo base
      let single: ResolvedPayment | null = null;
      let rawParts: any[] | undefined = createDto.payments;
      if (createDto.paymentType !== 'CREDITO') {
        if (Array.isArray(rawParts) && rawParts.length >= 2) {
          rawParts = await Promise.all(rawParts.map(async (p) => {
            const r = await this.cashService.resolvePayment(tenantId, p.method, p.methodId, p.reference, queryRunner.manager);
            return { ...p, method: r.kind, methodId: r.methodId, methodName: r.methodName, reference: r.reference };
          }));
        } else {
          single = await this.cashService.resolvePayment(tenantId, createDto.paymentMethod || 'EFECTIVO', createDto.paymentMethodId, createDto.paymentReference, queryRunner.manager);
        }
      }
      // Contado en varios medios (efectivo + transferencia…)
      let split = createDto.paymentType === 'CREDITO' || rest <= 0 ? null : normalizeSplitPayments(rawParts, rest);
      if (redeem) {
        // Lo pagado con puntos va como una parte más del pago; el resto, con los medios elegidos
        const others: SalePaymentPart[] = split || (rest > 0 && single
          ? [{ method: single.kind as any, amount: rest, ...(single.methodId ? { methodId: single.methodId, methodName: single.methodName } : {}), ...(single.reference ? { reference: single.reference } : {}) }]
          : []);
        split = [{ method: POINTS_METHOD, amount: redeem.value }, ...others];
      }
      // Caja abierta de quien vende (o la única abierta del negocio)
      const cashSessionId = await this.cashService.resolveSessionId(tenantId, userId, queryRunner.manager);

      const sale = this.saleRepository.create({
        strTenantId: tenantId,
        strInvoiceCode: invoiceCode,
        strProductId: strProductId,
        dtmDate: dtmDate,
        fltQuantity: fltQuantity,
        fltUnitPrice: fltUnitPrice,
        customerName: customerName,
        strCustomerId: createDto.customerId || null,
        items: createDto.items,
        subtotal: subtotal,
        tax: tax || 0,
        discount: discount || 0,
        total: total,
        withholdings: withholdings.length ? withholdings : null,
        withheldTotal: withheld,
        paymentType: createDto.paymentType === 'CREDITO' ? 'CREDITO' : 'CONTADO',
        paymentMethod: createDto.paymentType === 'CREDITO' ? null : redeem && rest <= 0 ? POINTS_METHOD : split ? MIXED_METHOD : (single?.kind || 'EFECTIVO'),
        payments: split,
        strPaymentMethodId: split ? null : single?.methodId || null,
        strPaymentReference: split ? null : single?.reference || null,
        strCashSessionId: cashSessionId,
        profit: profit.profit,
        // Vendedor: el elegido o, si no, quien registra la venta
        strSellerId: createDto.sellerId?.trim() || userId || null,
        strSellerName: (createDto.sellerId?.trim() ? createDto.sellerName?.trim() : createDto.sellerName?.trim() || userEmail)?.slice(0, 150) || null,
      });
      const savedSale = await queryRunner.manager.save(sale);

      // Puntos: se descuentan los redimidos y se suman los ganados con lo pagado en dinero
      let loyalty: SaleLoyalty | null = null;
      if (this.loyalty && loyaltyOn && createDto.customerId) {
        loyalty = await this.loyalty.applySale(queryRunner.manager, tenantId, {
          id: savedSale.strId, code: invoiceCode, customerId: createDto.customerId, customerName, redeem, earnBase: rest, actor: userEmail || null,
        });
        if (loyalty) {
          savedSale.intPointsEarned = loyalty.earned;
          savedSale.intPointsRedeemed = loyalty.redeemed;
          savedSale.fltPointsValue = loyalty.value;
          await queryRunner.manager.update(Sale, savedSale.strId, { intPointsEarned: loyalty.earned, intPointsRedeemed: loyalty.redeemed, fltPointsValue: loyalty.value });
        }
      }

      // Venta a crédito: valida crédito aprobado, mora y cupo (con la cuenta
      // bloqueada) y crea la cuenta por cobrar en la misma transacción.
      let receivable: any = null;
      if (createDto.paymentType === 'CREDITO') {
        receivable = await this.creditService.createReceivableForCreditSale(queryRunner.manager, tenantId, {
          customerId: createDto.customerId || null,
          customerName: customerName || 'Cliente',
          sourceType: 'SALE',
          sourceId: savedSale.strId,
          documentCode: invoiceCode,
          amount: Number(total) || 0,
          issueDate: typeof dtmDate === 'string' ? dtmDate.slice(0, 10) : undefined,
        });
      }

      // Lotes (FEFO): de qué compra sale cada material de reventa. Las líneas
      // resueltas van en el mismo orden que los ítems con producto (sin bonos).
      const lineLots: (LotPick[] | null)[] = [];
      if (this.lots && lotsOn) {
        const stockItems = (Array.isArray(createDto.items) ? createDto.items : []).filter((i: any) => i?.productId && i.itemType !== 'gift_card');
        const onHand = new Map<string, number>();
        for (const [idx, line] of resolved.entries()) {
          if (line.itemType !== 'material') { lineLots.push(null); continue; }
          const before = onHand.has(line.id) ? onHand.get(line.id)! : Number(line.entity?.ingQuantity) || 0;
          const picks = await this.lots.allocate(queryRunner.manager, tenantId, {
            materialId: line.id, materialName: line.entity?.strName, quantity: line.baseQuantity, onHand: before,
            preferredLotId: (stockItems[idx] as any)?.lotId || null,
          }, { type: 'SALE', id: savedSale.strId, code: invoiceCode, customerId: createDto.customerId || null, customerName, date: typeof dtmDate === 'string' ? dtmDate : null });
          onHand.set(line.id, before - line.baseQuantity);
          lineLots.push(picks);
          const item = stockItems[idx] as any;
          if (item) item.lots = picks.filter((p) => p.lotId).map((p) => ({ lotId: p.lotId, code: p.code, expiration: p.expiration, quantity: p.quantity }));
        }
        if (lineLots.some((l) => l?.some((p) => p.lotId))) {
          savedSale.items = createDto.items;
          await queryRunner.manager.update(Sale, savedSale.strId, { items: createDto.items as any });
        }
      }

      // Descontar stock y registrar la salida de CADA ítem
      // (materiales de reventa: presentaciones convertidas a su unidad de stock)
      await applyStockDelta(queryRunner.manager, tenantId, resolved, { onHand: -1 });
      for (const [idx, line] of resolved.entries()) {
        await queryRunner.manager.save(InventoryMovement, {
          strTenantId: tenantId,
          ...movementTarget(line),
          strType: 'OUT',
          strReason: 'SALE',
          fltQuantity: line.baseQuantity,
          fltUnitPrice: line.baseUnitPrice,
          strReferenceId: savedSale.strId,
          strNotes: `Venta ${invoiceCode}${LotsService.notes(lineLots[idx])}`.slice(0, 255),
          dtmDate: dtmDate
        });
      }

      await queryRunner.commitTransaction();

      // Facturación electrónica (si el negocio la tiene activa): después del
      // commit y sin esperar, para que la venta nunca dependa de la DIAN
      if (this.einvoicing) setImmediate(() => this.einvoicing!.emitForSale(tenantId, savedSale.strId).catch(() => {}));

      return {
        message: 'Venta registrada exitosamente',
        sale: savedSale,
        receivable,
        profit,
        appliedParams: {
          ivaPercent: params.IVA_PORCENTAJE,
          taxApplied: tax || 0,
          discountApplied: discount || 0,
          loyaltyPoints: loyalty?.earned || 0,
        },
        loyalty,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Anula una venta registrada por error: devuelve al inventario lo que salió
   * con ella (según sus movimientos de salida), anula su cuenta por cobrar si
   * fue a crédito (solo sin abonos) y la marca como anulada.
   */
  async voidSale(tenantId: string, id: string, reason: string, actorEmail?: string) {
    const why = String(reason || '').trim();
    if (!why) throw new BadRequestException('Escribe el motivo de la anulación.');

    const result = await this.dataSource.transaction(async (manager) => {
      const sale = await manager.findOne(Sale, { where: { strId: id, strTenantId: tenantId }, lock: { mode: 'pessimistic_write' } });
      if (!sale) throw new NotFoundException('Venta no encontrada');
      if (sale.dtmVoidedAt) throw new BadRequestException(`La venta ${sale.strInvoiceCode} ya está anulada.`);
      const code = sale.strInvoiceCode || sale.strId;

      if (sale.paymentType === 'CREDITO') {
        await this.creditService.voidReceivableForSource(manager, tenantId, 'SALE', sale.strId, `Venta ${code} anulada: ${why}`);
      }

      // Lo que salió del inventario con la venta vuelve a entrar, ítem por ítem
      const outs = await manager.find(InventoryMovement, {
        where: { strTenantId: tenantId, strReferenceId: sale.strId, strType: 'OUT', strReason: 'SALE' },
      });
      const today = todayCo();
      for (const m of outs) {
        const line = {
          itemType: m.strMaterialId ? 'material' : m.strTransformedMaterialId ? 'material_t' : m.strComboId ? 'kit' : 'product',
          id: m.strMaterialId || m.strTransformedMaterialId || m.strComboId || m.strProductId,
          baseQuantity: Number(m.fltQuantity) || 0,
        } as ResolvedStockLine;
        if (!line.id || line.baseQuantity <= 0) continue;
        await applyStockDelta(manager, tenantId, [line], { onHand: 1 });
        // Vuelve al costo, no al precio de venta (fltUnitPrice de la salida): el
        // Kardex promedia las entradas por su valor y el costo no debe subir.
        const cost = await currentUnitCost(manager, tenantId, line);
        await manager.save(InventoryMovement, {
          strTenantId: tenantId,
          ...movementTarget(line),
          strType: 'IN',
          strReason: 'SALE_VOID',
          fltQuantity: m.fltQuantity,
          fltUnitPrice: cost > 0 ? cost : m.fltUnitPrice,
          strReferenceId: sale.strId,
          strNotes: `Anulación venta ${code}`,
          dtmDate: today as any,
        });
      }

      // Lotes: las unidades vuelven a los lotes de los que salieron
      if (this.lots) await this.lots.reverse(manager, tenantId, 'SALE', sale.strId);

      // Puntos: se devuelven los redimidos y se quitan los ganados
      if (this.loyalty && (sale.intPointsEarned || sale.intPointsRedeemed)) {
        await this.loyalty.reverseSale(manager, tenantId, { id: sale.strId, code, customerId: sale.strCustomerId }, actorEmail || null);
      }

      sale.dtmVoidedAt = new Date();
      sale.strVoidReason = why.slice(0, 300);
      sale.strVoidedBy = actorEmail || null;
      await manager.save(sale);
      return { message: `Venta ${code} anulada`, sale, restoredItems: outs.length };
    });
    // Con documento electrónico, la anulación es una nota crédito (la venta electrónica no se borra)
    if (this.einvoicing) setImmediate(() => this.einvoicing!.creditNoteForSale(tenantId, id, why).catch(() => {}));
    return result;
  }

  async findAll(tenantId: string, includeVoided = false) {
    const qb = this.saleRepository
      .createQueryBuilder('sale')
      .where('sale.strTenantId = :tenantId', { tenantId });
    // Las anuladas solo se piden para la lista de ventas; el resto de pantallas
    // (paneles, Excel del día, clientes) suma solo ventas vigentes.
    if (!includeVoided) qb.andWhere('sale.dtmVoidedAt IS NULL');
    const sales = await qb.orderBy('sale.dtmCreationDate', 'DESC').getMany();

    // Cargar productos
    const salesWithProducts = await Promise.all(
      sales.map(async (sale) => {
        const product = await this.productRepository.findOne({
          where: { strId: sale.strProductId },
        });
        return { ...sale, product };
      })
    );

    return { data: salesWithProducts };
  }

  /** Ventas por vendedor en un rango de fechas (por defecto, el mes en curso). */
  async sellerReport(tenantId: string, from?: string, to?: string, viewer: { id?: string | null; isAdmin?: boolean } = { isAdmin: true }) {
    const range = reportRange(from, to);
    const [sales, settings] = await Promise.all([
      this.saleRepository.createQueryBuilder('s')
        .select(['s.strSellerId', 's.strSellerName', 's.total', 's.tax', 's.profit', 's.paymentType', 's.items', 's.fltQuantity', 's.dtmVoidedAt', 's.dtmCreationDate'])
        .where('s.strTenantId = :tenantId AND s.dtmDate BETWEEN :from AND :to', { tenantId, ...range })
        .getMany(),
      this.sellerSettingRepository.find({ where: { tenantId } }),
    ]);
    const today = reportRange().to;
    const report = sellerReport(sales, { settings, goalMonths: goalMonths(range.from, range.to, today) });
    return { ...range, ...reportForViewer(report, viewer.id || null, !!viewer.isAdmin) };
  }

  /** Comisión y meta de cada vendedor y la meta del negocio. Quien no es administrador solo ve las suyas. */
  async sellerSettings(tenantId: string, viewer: { id?: string | null; isAdmin?: boolean }) {
    const rows = await this.sellerSettingRepository.find({ where: { tenantId }, order: { sellerName: 'ASC' } });
    const visible = viewer.isAdmin ? rows : rows.filter((r) => r.sellerId === viewer.id || r.sellerId === BUSINESS_GOAL);
    return visible.map((r) => ({
      sellerId: r.sellerId,
      sellerName: r.sellerName,
      commissionPercent: Number(r.commissionPercent) || 0,
      monthlyGoal: r.monthlyGoal === null ? null : Number(r.monthlyGoal),
      updatedAt: r.updatedAt,
    }));
  }

  async saveSellerSetting(tenantId: string, sellerId: string, dto: { sellerName?: string; commissionPercent?: number; monthlyGoal?: number | null }, actor?: string | null) {
    const id = String(sellerId || '').trim();
    if (!id || id.length > 64) throw new BadRequestException('Vendedor no válido.');
    const err = sellerSettingError(dto);
    if (err) throw new BadRequestException(err);
    let row = await this.sellerSettingRepository.findOne({ where: { tenantId, sellerId: id } });
    if (!row) row = this.sellerSettingRepository.create({ tenantId, sellerId: id, commissionPercent: 0, monthlyGoal: null });
    if (id === BUSINESS_GOAL) row.sellerName = 'Negocio';
    else if (dto.sellerName?.trim()) row.sellerName = dto.sellerName.trim().slice(0, 150);
    if (dto.commissionPercent !== undefined) row.commissionPercent = id === BUSINESS_GOAL ? 0 : Math.round(Number(dto.commissionPercent) * 100) / 100;
    if (dto.monthlyGoal !== undefined) row.monthlyGoal = dto.monthlyGoal === null || Number(dto.monthlyGoal) === 0 ? null : Math.round(Number(dto.monthlyGoal) * 100) / 100;
    row.updatedBy = actor ? String(actor).slice(0, 150) : null;
    await this.sellerSettingRepository.save(row);
    return { sellerId: row.sellerId, sellerName: row.sellerName, commissionPercent: Number(row.commissionPercent) || 0, monthlyGoal: row.monthlyGoal === null ? null : Number(row.monthlyGoal) };
  }

  /** Corrige el vendedor de una venta (no toca caja, inventario ni factura). */
  async updateSeller(tenantId: string, id: string, sellerId: string, sellerName: string) {
    const sale = await this.saleRepository.findOne({ where: { strId: id, strTenantId: tenantId } });
    if (!sale) throw new NotFoundException('Venta no encontrada');
    sale.strSellerId = sellerId.trim();
    sale.strSellerName = sellerName.trim().slice(0, 150);
    await this.saleRepository.save(sale);
    return { id: sale.strId, sellerId: sale.strSellerId, sellerName: sale.strSellerName };
  }

  async findByProduct(tenantId: string, productId: string) {
    return this.saleRepository.find({
      where: { strTenantId: tenantId, strProductId: productId, dtmVoidedAt: IsNull() },
      order: { dtmCreationDate: 'DESC' },
    });
  }

  async getStats(tenantId: string) {
    // Ventas directas
    const sales = await this.saleRepository.find({
      where: { strTenantId: tenantId, dtmVoidedAt: IsNull() },
    });

    const directSalesCount = sales.length;
    const directSalesRevenue = sales.reduce((sum, sale) => {
      const saleTotal = sale.total ? parseFloat(sale.total.toString()) : (parseFloat(sale.fltQuantity.toString()) * parseFloat(sale.fltUnitPrice.toString()));
      return sum + saleTotal;
    }, 0);

    // Pedidos entregados/facturados (también cuentan como ingresos)
    const completedOrders = await this.orderRepository.find({
      where: {
        tenantId,
        status: In([OrderStatus.DELIVERED, OrderStatus.INVOICED]),
      },
    });

    const ordersCount = completedOrders.length;
    const ordersRevenue = completedOrders.reduce((sum, order) => {
      return sum + (parseFloat(order.total?.toString() || '0'));
    }, 0);

    // Pedidos pendientes (confirmados + en producción + listos)
    const pendingOrders = await this.orderRepository.count({
      where: {
        tenantId,
        status: In([OrderStatus.CONFIRMED, OrderStatus.IN_PRODUCTION, OrderStatus.READY, OrderStatus.OUT_FOR_DELIVERY]),
      },
    });

    return {
      totalSales: directSalesCount + ordersCount,
      totalRevenue: directSalesRevenue + ordersRevenue,
      pendingSales: pendingOrders,
      // Desglose
      directSales: directSalesCount,
      directRevenue: directSalesRevenue,
      ordersSales: ordersCount,
      ordersRevenue: ordersRevenue,
    };
  }

  async getChartData(tenantId: string) {
    const sales = await this.saleRepository.find({
      where: { strTenantId: tenantId, dtmVoidedAt: IsNull() },
      order: { dtmCreationDate: 'ASC' },
      relations: [],
    });

    // Agrupar por día
    const dailyData: Record<string, number> = {};
    const productTotals: Record<string, number> = {};

    for (const sale of sales) {
      const total = sale.total 
        ? parseFloat(sale.total.toString()) 
        : parseFloat(sale.fltQuantity.toString()) * parseFloat(sale.fltUnitPrice.toString());

      // Agrupar por fecha (formato ISO sin hora)
      const dateKey = sale.dtmCreationDate 
        ? new Date(sale.dtmCreationDate).toISOString().split('T')[0]
        : sale.dtmDate?.toString()?.split('T')[0] || new Date().toISOString().split('T')[0];
      
      dailyData[dateKey] = (dailyData[dateKey] || 0) + total;

      // Top productos
      const productId = sale.strProductId || 'unknown';
      productTotals[productId] = (productTotals[productId] || 0) + total;
    }

    // Obtener nombres de productos para el top 5
    const topProductIds = Object.entries(productTotals)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 5)
      .map(([id]) => id);

    const topProducts = await Promise.all(
      topProductIds.map(async (id) => {
        const product = await this.productRepository.findOne({ where: { strId: id } });
        return {
          id,
          name: product?.strName || 'Producto eliminado',
          total: productTotals[id],
        };
      })
    );

    return {
      daily: Object.entries(dailyData).map(([date, total]) => ({ date, total })),
      topProducts,
      totalSales: sales.length,
    };
  }
}
