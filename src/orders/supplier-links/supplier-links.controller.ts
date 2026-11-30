import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { GetTenantId } from '../../common/decorators/get-tenant-id.decorator';
import { SupplierLinksService } from './supplier-links.service';

/**
 * Tienda ↔ taller enlazados. Lo ve todo el equipo; invitar, aceptar,
 * cancelar y enlazar productos lo hace el administrador.
 */
@Controller('supplier-links')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SupplierLinksController {
  constructor(private readonly links: SupplierLinksService) {}

  @Get()
  @Roles('admin', 'operator', 'viewer')
  list(@GetTenantId() tenantId: string) {
    return this.links.list(tenantId);
  }

  /** La tienda crea (o recupera) su código de invitación. */
  @Post('invite')
  @Roles('admin')
  invite(@GetTenantId() tenantId: string) {
    return this.links.invite(tenantId);
  }

  /** El taller acepta con el código. */
  @Post('accept')
  @Roles('admin')
  accept(@GetTenantId() tenantId: string, @Body() body: { code?: string }) {
    return this.links.accept(tenantId, body?.code);
  }

  @Delete(':id')
  @Roles('admin')
  revoke(@GetTenantId() tenantId: string, @Param('id') id: string) {
    return this.links.revoke(id, tenantId);
  }

  /** Productos del taller (para enlazarlos). Solo la tienda del enlace. */
  @Get(':id/catalog')
  @Roles('admin', 'operator', 'viewer')
  catalog(@GetTenantId() tenantId: string, @Param('id') id: string) {
    return this.links.workshopCatalog(id, tenantId);
  }

  /** Productos de la tienda y a cuál del taller están enlazados. */
  @Get(':id/products')
  @Roles('admin', 'operator', 'viewer')
  mappings(@GetTenantId() tenantId: string, @Param('id') id: string) {
    return this.links.mappings(id, tenantId);
  }

  @Put(':id/products/:productId')
  @Roles('admin')
  setMapping(@GetTenantId() tenantId: string, @Param('id') id: string, @Param('productId') productId: string, @Body() body: { workshopProductId?: string | null }) {
    return this.links.setMapping(id, tenantId, productId, body?.workshopProductId || null);
  }
}
