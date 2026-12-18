import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { ModuleGuard, RequireModule } from '../business-modules/module.guard';
import { CreatePriceListDto, SetCustomerPricingDto, SetPriceListItemsDto, UpdatePriceListDto } from './dto/price-lists.dto';
import { PriceListsService } from './price-lists.service';

/**
 * Listas de precios y descuento por cliente. Consultar: cualquier rol del
 * panel; crear, editar y asignar: solo el administrador.
 */
@Controller('price-lists')
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule('priceLists')
export class PriceListsController {
  constructor(private readonly service: PriceListsService) {}

  @Get()
  @Roles('admin', 'operator', 'viewer')
  list(@GetTenantId() tenantId: string) {
    return this.service.list(tenantId);
  }

  @Post()
  @Roles('admin')
  create(@GetTenantId() tenantId: string, @Body() dto: CreatePriceListDto) {
    return this.service.create(tenantId, dto);
  }

  @Get('customers')
  @Roles('admin', 'operator', 'viewer')
  customers(@GetTenantId() tenantId: string) {
    return this.service.customers(tenantId);
  }

  @Put('customers/:customerId')
  @Roles('admin')
  setCustomer(@GetTenantId() tenantId: string, @Param('customerId', ParseUUIDPipe) customerId: string, @Body() dto: SetCustomerPricingDto, @Req() req: Request) {
    return this.service.setCustomer(tenantId, customerId, dto, (req.user as any)?.email || null);
  }

  @Get(':id')
  @Roles('admin', 'operator', 'viewer')
  detail(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(tenantId, id);
  }

  @Patch(':id')
  @Roles('admin')
  update(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePriceListDto) {
    return this.service.update(tenantId, id, dto);
  }

  @Put(':id/items')
  @Roles('admin')
  setItems(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetPriceListItemsDto) {
    return this.service.setItems(tenantId, id, dto);
  }
}
