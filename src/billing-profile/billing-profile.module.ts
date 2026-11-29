import { Body, Controller, Get, Module, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { BillingProfileService } from './billing-profile.service';

/** Configuración › Datos de facturación: solo el administrador (dueño) del negocio. */
@Controller('billing-profile')
@UseGuards(JwtAuthGuard, RolesGuard)
export class BillingProfileController {
  constructor(private readonly service: BillingProfileService) {}

  @Get()
  @Roles('admin')
  get(@GetTenantId() tenantId: string) {
    return this.service.get(tenantId);
  }

  @Put()
  @Roles('admin')
  save(@GetTenantId() tenantId: string, @Body() body: any) {
    return this.service.save(tenantId, body);
  }
}

@Module({
  controllers: [BillingProfileController],
  providers: [BillingProfileService],
})
export class BillingProfileModule {}
