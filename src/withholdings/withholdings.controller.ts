import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { ModuleGuard, RequireModule } from '../business-modules/module.guard';
import { CreateWithholdingConceptDto, UpdateWithholdingConceptDto } from './dto/withholdings.dto';
import { WithholdingsService } from './withholdings.service';

/**
 * Retenciones: el maestro lo ve cualquier rol del panel (se elige al comprar y
 * vender); lo crea y lo cambia el administrador. Informe y certificados:
 * administrador y visor.
 */
@Controller('withholdings')
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule('withholdings')
export class WithholdingsController {
  constructor(private readonly service: WithholdingsService) {}

  @Get()
  @Roles('admin', 'operator', 'viewer')
  list(@GetTenantId() tenantId: string) {
    return this.service.list(tenantId);
  }

  @Post()
  @Roles('admin')
  create(@GetTenantId() tenantId: string, @Body() dto: CreateWithholdingConceptDto) {
    return this.service.create(tenantId, dto);
  }

  @Get('report')
  @Roles('admin', 'viewer')
  report(@GetTenantId() tenantId: string, @Query('from') from: string, @Query('to') to: string) {
    return this.service.report(tenantId, from, to);
  }

  @Get('certificate/:supplierId')
  @Roles('admin', 'viewer')
  certificate(@GetTenantId() tenantId: string, @Param('supplierId', ParseUUIDPipe) supplierId: string, @Query('from') from: string, @Query('to') to: string) {
    return this.service.certificate(tenantId, supplierId, from, to);
  }

  @Patch(':id')
  @Roles('admin')
  update(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWithholdingConceptDto) {
    return this.service.update(tenantId, id, dto);
  }
}
