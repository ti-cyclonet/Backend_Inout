import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { PromotionsService } from './promotions.service';
import { PricingService } from './pricing.service';
import { CreatePromotionDto, MarketplaceQuoteDto, PanelQuoteDto, UpdatePromotionDto } from './dto/promotion.dto';
import { PriceListsService } from '../price-lists/price-lists.service';
import { BusinessModulesService } from '../business-modules/business-modules.service';
import { FeatureGuard, RequireFeature } from '../usage-counters/guards/feature.guard';

/**
 * Promociones. Crear/editar/eliminar: solo admin. Consultar y cotizar: todos
 * los roles de InOut. El MarketPlace usa las rutas públicas (promos en curso
 * y cotización del carrito, que calcula el precio en el servidor).
 */
@Controller('promotions')
export class PromotionsController {
  constructor(
    private readonly promotionsService: PromotionsService,
    private readonly pricingService: PricingService,
    private readonly priceLists: PriceListsService,
    private readonly modules: BusinessModulesService,
  ) {}

  /** Público: promociones en curso ahora en el MarketPlace (etiquetas en el catálogo). */
  @Get('tenant/:tenantId/live')
  live(@Param('tenantId') tenantId: string) {
    return this.promotionsService.findLiveForMarketplace(tenantId);
  }

  /** Público: precio del carrito del MarketPlace (el mismo cálculo que al crear el pedido). */
  @Post('marketplace/quote')
  marketplaceQuote(@Body() dto: MarketplaceQuoteDto) {
    return this.pricingService.priceLines(dto.tenantId, dto.items, 'MARKETPLACE', 'ENFORCE');
  }

  /**
   * Panel: precio sugerido para las líneas (normal, mejor promoción vigente
   * y, con `customerId`, el de la lista de precios y el descuento del cliente).
   */
  @Post('quote')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'operator', 'viewer')
  async quote(@GetTenantId() tenantId: string, @Body() dto: PanelQuoteDto) {
    const customer = dto.customerId && (await this.modules.isEnabledSafe(tenantId, 'priceLists'))
      ? await this.priceLists.pricingFor(tenantId, dto.customerId)
      : null;
    return this.pricingService.priceLines(tenantId, dto.items, 'POS', 'ENFORCE', { customer });
  }

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'operator', 'viewer')
  findAll(@GetTenantId() tenantId: string) {
    return this.promotionsService.findAll(tenantId);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'operator', 'viewer')
  findOne(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.promotionsService.findOne(tenantId, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard, FeatureGuard)
  @RequireFeature('fCombosPromos')
  @Roles('admin')
  create(@GetTenantId() tenantId: string, @Body() dto: CreatePromotionDto) {
    return this.promotionsService.create(tenantId, dto);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  update(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePromotionDto) {
    return this.promotionsService.update(tenantId, id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  remove(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.promotionsService.remove(tenantId, id);
  }
}
