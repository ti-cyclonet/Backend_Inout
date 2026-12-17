import { ModuleGuard, RequireModule } from '../business-modules/module.guard';
import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyAdjustDto, LoyaltySettingsDto } from './dto/loyalty.dto';

/** Programa de puntos de fidelización de los clientes del negocio. */
@RequireModule('loyalty')
@Controller('loyalty')
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get('settings')
  @Roles('admin', 'operator', 'viewer')
  settings(@GetTenantId() tenantId: string) {
    return this.loyalty.getSettings(tenantId);
  }

  @Put('settings')
  @Roles('admin')
  saveSettings(@GetTenantId() tenantId: string, @Body() dto: LoyaltySettingsDto, @Req() req: Request) {
    return this.loyalty.saveSettings(tenantId, dto, (req.user as any)?.email || null);
  }

  @Get('summary')
  @Roles('admin', 'operator', 'viewer')
  summary(@GetTenantId() tenantId: string) {
    return this.loyalty.summary(tenantId);
  }

  /** Saldos de varios clientes: ?ids=a,b,c */
  @Get('balances')
  @Roles('admin', 'operator', 'viewer')
  balances(@GetTenantId() tenantId: string, @Query('ids') ids?: string) {
    return this.loyalty.balances(tenantId, String(ids || '').split(',').map((s) => s.trim()));
  }

  @Get('customers/:customerId')
  @Roles('admin', 'operator', 'viewer')
  customer(@GetTenantId() tenantId: string, @Param('customerId') customerId: string) {
    return this.loyalty.customer(tenantId, customerId);
  }

  @Post('customers/:customerId/adjust')
  @Roles('admin')
  adjust(@GetTenantId() tenantId: string, @Param('customerId') customerId: string, @Body() dto: LoyaltyAdjustDto, @Req() req: Request) {
    return this.loyalty.adjust(tenantId, customerId, dto.points, dto.reason, (req.user as any)?.email || null, dto.customerName);
  }
}
