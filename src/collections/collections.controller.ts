import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { CollectionsService } from './collections.service';
import { CollectionInput } from './collection-rules';

/** Público: colecciones vigentes y próximas de una tienda en línea. */
@Controller('collections/store')
export class CollectionsStoreController {
  constructor(private readonly collections: CollectionsService) {}

  @Get(':tenantId')
  storefront(@Param('tenantId') tenantId: string) {
    return this.collections.storefront(tenantId);
  }
}

/** Panel: colecciones por temporada. Lo ve todo el equipo; cambiarlas, el administrador. */
@Controller('collections')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  @Roles('admin', 'operator', 'viewer')
  list(@GetTenantId() tenantId: string) {
    return this.collections.list(tenantId);
  }

  @Get('products')
  @Roles('admin', 'operator', 'viewer')
  pickable(@GetTenantId() tenantId: string) {
    return this.collections.pickableProducts(tenantId);
  }

  @Post()
  @Roles('admin')
  create(@GetTenantId() tenantId: string, @Body() body: CollectionInput) {
    return this.collections.create(tenantId, body || {});
  }

  @Patch(':id')
  @Roles('admin')
  update(@GetTenantId() tenantId: string, @Param('id') id: string, @Body() body: CollectionInput) {
    return this.collections.update(id, tenantId, body || {});
  }

  @Delete(':id')
  @Roles('admin')
  remove(@GetTenantId() tenantId: string, @Param('id') id: string) {
    return this.collections.remove(id, tenantId);
  }

  @Put(':id/products')
  @Roles('admin')
  setProducts(@GetTenantId() tenantId: string, @Param('id') id: string, @Body() body: { productIds?: unknown }) {
    return this.collections.setProducts(id, tenantId, body?.productIds);
  }

  @Get(':id/report')
  @Roles('admin', 'operator', 'viewer')
  report(@GetTenantId() tenantId: string, @Param('id') id: string) {
    return this.collections.report(id, tenantId);
  }
}
