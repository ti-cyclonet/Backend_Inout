import { ModuleGuard, RequireModule } from '../business-modules/module.guard';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { CashActor } from '../cash/cash.service';
import { CreatePurchaseInvoiceDto, SupplierPaymentDto, VoidPurchaseInvoiceDto } from './dto/payables.dto';
import { InvoiceFilter, PayablesService } from './payables.service';
import { BusinessModulesService } from '../business-modules/business-modules.service';

const actorOf = (req: Request): CashActor => {
  const u = req.user as any;
  return { id: u?.id || null, email: u?.email || null, role: u?.role || null };
};

/**
 * Facturas de compra y cuentas por pagar. Registrar y abonar: administrador u
 * operador; anular la compra completa: solo el administrador.
 */
@Controller('purchase-invoices')
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
export class PayablesController {
  constructor(private readonly payables: PayablesService, private readonly modules: BusinessModulesService) {}

  @Get()
  @Roles('admin', 'operator', 'viewer')
  list(
    @GetTenantId() tenantId: string,
    @Query('status') status?: InvoiceFilter,
    @Query('supplierId') supplierId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const f: InvoiceFilter = ['open', 'paid', 'void', 'all'].includes(String(status)) ? (status as InvoiceFilter) : 'open';
    return this.payables.list(tenantId, f, supplierId, from, to);
  }

  @RequireModule('payables')

  @Get('summary')
  @Roles('admin', 'operator', 'viewer')
  summary(@GetTenantId() tenantId: string) {
    return this.payables.summary(tenantId);
  }

  @Get(':id')
  @Roles('admin', 'operator', 'viewer')
  detail(@GetTenantId() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payables.detail(tenantId, id);
  }

  @Post()
  @Roles('admin', 'operator')
  async create(@GetTenantId() tenantId: string, @Req() req: Request, @Body() dto: CreatePurchaseInvoiceDto) {
    // Sin cuentas por pagar, la compra queda pagada de contado
    const [onCredit, withholdings] = await Promise.all([
      this.modules.isEnabledSafe(tenantId, 'payables'),
      this.modules.isEnabledSafe(tenantId, 'withholdings'),
    ]);
    return this.payables.create(tenantId, actorOf(req), dto, { onCredit, withholdings });
  }

  @RequireModule('payables')

  @Post(':id/payments')
  @Roles('admin', 'operator')
  pay(@GetTenantId() tenantId: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SupplierPaymentDto) {
    return this.payables.pay(tenantId, actorOf(req), id, dto);
  }

  @Post(':id/void')
  @Roles('admin')
  void(@GetTenantId() tenantId: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidPurchaseInvoiceDto) {
    return this.payables.void(tenantId, actorOf(req), id, dto);
  }
}
