import { WithholdingsModule } from '../withholdings/withholdings.module';
import { BusinessModulesModule } from '../business-modules/business-modules.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PurchaseInvoice } from './entities/purchase-invoice.entity';
import { SupplierPayment } from './entities/supplier-payment.entity';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { PayablesController } from './payables.controller';
import { PayablesService } from './payables.service';

/** Factura de compra y cuentas por pagar a proveedores (usa CashService, que es global). */
@Module({
  imports: [BusinessModulesModule, WithholdingsModule, TypeOrmModule.forFeature([PurchaseInvoice, SupplierPayment, Supplier])],
  controllers: [PayablesController],
  providers: [PayablesService],
})
export class PayablesModule {}
