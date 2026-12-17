import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { LotsService } from './lots.service';

class UpdateLotDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  code?: string | null;
}

/** Lotes de los materiales (cada compra es un lote) y su trazabilidad. */
@Controller('lots')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LotsController {
  constructor(private readonly lots: LotsService) {}

  /** Lotes de un material con saldo y lo vendido: ?materialId= */
  @Get()
  @Roles('admin', 'operator', 'viewer')
  list(@GetTenantId() tenantId: string, @Query('materialId', ParseUUIDPipe) materialId: string) {
    return this.lots.list(tenantId, materialId);
  }

  /** Lotes con saldo y la propuesta FEFO para vender ?quantity= */
  @Get('options')
  @Roles('admin', 'operator')
  options(@GetTenantId() tenantId: string, @Query('materialId', ParseUUIDPipe) materialId: string, @Query('quantity') quantity?: string) {
    return this.lots.options(tenantId, materialId, Number(quantity) || 1);
  }

  /** Lotes que salieron en una venta o pedido. */
  @Get('source/:id')
  @Roles('admin', 'operator', 'viewer')
  bySource(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.lots.bySource(tenantId, id);
  }

  /** A quién se vendió un lote. */
  @Get(':id/movements')
  @Roles('admin', 'operator', 'viewer')
  movements(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.lots.movements(tenantId, id);
  }

  @Patch(':id')
  @Roles('admin', 'operator')
  update(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLotDto) {
    return this.lots.updateCode(tenantId, id, dto.code ?? null);
  }
}
