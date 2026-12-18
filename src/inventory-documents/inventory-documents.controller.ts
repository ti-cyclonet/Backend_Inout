import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { CashActor } from '../cash/cash.service';
import { BusinessModulesService } from '../business-modules/business-modules.service';
import { ModuleGuard, RequireModule } from '../business-modules/module.guard';
import { CreateInventoryDocumentDto, CreateInventoryReasonDto, UpdateInventoryReasonDto, VoidInventoryDocumentDto } from './dto/inventory-documents.dto';
import { InventoryDocumentsService } from './inventory-documents.service';

const actorOf = (req: Request): CashActor => {
  const u = req.user as any;
  return { id: u?.id || null, email: u?.email || null, role: u?.role || null };
};

/**
 * Documentos de entrada y salida de inventario. Registrar: administrador u
 * operador; anular y configurar motivos: solo el administrador.
 */
@Controller('inventory-documents')
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule('stockDocs')
export class InventoryDocumentsController {
  constructor(private readonly service: InventoryDocumentsService, private readonly modules: BusinessModulesService) {}

  @Get('reasons')
  @Roles('admin', 'operator', 'viewer')
  reasons(@GetTenantId() tenantId: string, @Query('all') all?: string) {
    return this.service.listReasons(tenantId, all === '1' || all === 'true');
  }

  @Post('reasons')
  @Roles('admin')
  createReason(@GetTenantId() tenantId: string, @Body() dto: CreateInventoryReasonDto) {
    return this.service.createReason(tenantId, dto);
  }

  @Patch('reasons/:id')
  @Roles('admin')
  updateReason(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateInventoryReasonDto) {
    return this.service.updateReason(tenantId, id, dto);
  }

  @Get()
  @Roles('admin', 'operator', 'viewer')
  list(
    @GetTenantId() tenantId: string,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.list(tenantId, { type, status, from, to });
  }

  @Get(':id')
  @Roles('admin', 'operator', 'viewer')
  detail(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(tenantId, id);
  }

  @Post()
  @Roles('admin', 'operator')
  async create(@GetTenantId() tenantId: string, @Req() req: Request, @Body() dto: CreateInventoryDocumentDto) {
    const lotsOn = await this.modules.isEnabledSafe(tenantId, 'lots');
    return this.service.create(tenantId, actorOf(req), dto, { lotsOn });
  }

  @Post(':id/void')
  @Roles('admin')
  void(@GetTenantId() tenantId: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidInventoryDocumentDto) {
    return this.service.void(tenantId, actorOf(req), id, dto.reason);
  }
}
