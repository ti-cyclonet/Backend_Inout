import { Body, Controller, Get, HttpCode, Module, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { InternalKeyGuard } from '../common/internal-key.guard';
import { BusinessParamsModule } from '../config/business-params.module';
import { MarketplaceConfigModule } from '../marketplace-config/marketplace-config.module';
import { OrdersModule } from '../orders/orders.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { UsageCountersModule } from '../usage-counters/usage-counters.module';
import { PartOrderDto, PartQuoteDto, PartStatusDto, SearchPartsQuery } from './magenta-parts.dto';
import { MagentaPartsService } from './magenta-parts.service';

/** Panel: el negocio activa «Vender a técnicos de Magenta». */
@Controller('magenta-sales')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MagentaSalesController {
  constructor(private readonly parts: MagentaPartsService) {}

  @Get()
  @Roles('admin', 'operator', 'viewer')
  get(@GetTenantId() tenantId: string) {
    return this.parts.getSettings(tenantId);
  }

  @Get('items')
  @Roles('admin', 'operator', 'viewer')
  items(@GetTenantId() tenantId: string) {
    return this.parts.items(tenantId);
  }

  @Patch()
  @Roles('admin')
  update(@GetTenantId() tenantId: string, @Body() body: any) {
    return this.parts.updateSettings(tenantId, body);
  }
}

/** Entre backends: solo Magenta, con la clave interna. */
@Controller('internal/magenta')
@UseGuards(InternalKeyGuard)
export class MagentaPartsController {
  constructor(private readonly parts: MagentaPartsService) {}

  @Get('availability')
  availability(@Query() query: SearchPartsQuery) {
    return this.parts.availability(query.city);
  }

  @Get('parts')
  search(@Query() query: SearchPartsQuery) {
    return this.parts.search(query);
  }

  @Post('quote')
  @HttpCode(200)
  quote(@Body() dto: PartQuoteDto) {
    return this.parts.quote(dto);
  }

  @Post('orders')
  order(@Body() dto: PartOrderDto) {
    return this.parts.order(dto);
  }

  @Post('orders/status')
  @HttpCode(200)
  status(@Body() dto: PartStatusDto) {
    return this.parts.status(dto.refs);
  }
}

@Module({
  imports: [BusinessParamsModule, MarketplaceConfigModule, OrdersModule, PromotionsModule, UsageCountersModule],
  controllers: [MagentaSalesController, MagentaPartsController],
  providers: [MagentaPartsService],
})
export class MagentaPartsModule {}
