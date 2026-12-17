import { ModuleGuard, RequireModule } from '../business-modules/module.guard';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { CashActor, CashService } from './cash.service';
import { CashCutDto, CashMovementDto, CreatePaymentMethodDto, OpenCashDto, UpdatePaymentMethodDto } from './dto/cash.dto';

const actorOf = (req: Request): CashActor => {
  const u = req.user as any;
  return { id: u?.id || null, email: u?.email || null, role: u?.role || null };
};

/**
 * Medios de pago (todos los consultan; solo el administrador los configura)
 * y caja: abrir, retiros/gastos/ingresos, corte X y cierre Z (admin u operador).
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Get('payment-methods')
  @Roles('admin', 'operator', 'viewer')
  listMethods(@GetTenantId() tenantId: string) {
    return this.cash.listMethods(tenantId);
  }

  @Post('payment-methods')
  @Roles('admin')
  createMethod(@GetTenantId() tenantId: string, @Body() dto: CreatePaymentMethodDto) {
    return this.cash.createMethod(tenantId, dto);
  }

  @Patch('payment-methods/:id')
  @Roles('admin')
  updateMethod(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePaymentMethodDto) {
    return this.cash.updateMethod(tenantId, id, dto);
  }

  @RequireModule('cash')

  @Get('cash/current')
  @Roles('admin', 'operator', 'viewer')
  current(@GetTenantId() tenantId: string, @Req() req: Request) {
    return this.cash.current(tenantId, actorOf(req));
  }

  @RequireModule('cash')

  @Get('cash/sessions')
  @Roles('admin', 'operator', 'viewer')
  list(@GetTenantId() tenantId: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.cash.list(tenantId, from, to);
  }

  @RequireModule('cash')

  @Get('cash/sessions/:id')
  @Roles('admin', 'operator', 'viewer')
  detail(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cash.detail(tenantId, id);
  }

  @RequireModule('cash')

  @Post('cash/sessions')
  @Roles('admin', 'operator')
  open(@GetTenantId() tenantId: string, @Req() req: Request, @Body() dto: OpenCashDto) {
    return this.cash.open(tenantId, actorOf(req), dto);
  }

  @RequireModule('cash')

  @Post('cash/sessions/:id/movements')
  @Roles('admin', 'operator')
  movement(@GetTenantId() tenantId: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CashMovementDto) {
    return this.cash.addMovement(tenantId, actorOf(req), id, dto);
  }

  @RequireModule('cash')

  @Post('cash/sessions/:id/cut-x')
  @Roles('admin', 'operator')
  cutX(@GetTenantId() tenantId: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CashCutDto) {
    return this.cash.cut(tenantId, actorOf(req), id, 'X', dto);
  }

  @RequireModule('cash')

  @Post('cash/sessions/:id/close')
  @Roles('admin', 'operator')
  close(@GetTenantId() tenantId: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CashCutDto) {
    return this.cash.cut(tenantId, actorOf(req), id, 'Z', dto);
  }
}
