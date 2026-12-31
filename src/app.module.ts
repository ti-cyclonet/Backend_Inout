import { MagentaPartsModule } from './magenta-parts/magenta-parts.module';
import { EcosystemMetricsModule } from './ecosystem-metrics/ecosystem-metrics.module';
import { WithholdingsModule } from './withholdings/withholdings.module';
import { WithholdingConcept } from './withholdings/entities/withholding-concept.entity';
import { PriceListsModule } from './price-lists/price-lists.module';
import { PriceList } from './price-lists/entities/price-list.entity';
import { PriceListItem } from './price-lists/entities/price-list-item.entity';
import { CustomerPricing } from './price-lists/entities/customer-pricing.entity';
import { InventoryDocumentsModule } from './inventory-documents/inventory-documents.module';
import { InventoryDocument } from './inventory-documents/entities/inventory-document.entity';
import { InventoryReason } from './inventory-documents/entities/inventory-reason.entity';
import { OnpremLicenseModule } from './onprem-license/onprem-license.module';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { GiftCard, GiftCardMovement } from './orders/gift-cards/gift-card.entity';
import { DashboardModule } from './dashboard/dashboard.module';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerMiddleware } from './common/middleware/logger.middleware';
import { MaterialsModule } from './materials/material.module';
import { MaterialsTModule } from './materials-t/material.t.module';
import { TasksModule } from './tasks/tasks.module';
import { CommonModule } from './common/common.module';
import { PeriodsModule } from './periods/periods.module';
import { CustomerParametersPeriodsModule } from './customer-parameters-periods/customer-parameters-periods.module';
import { SuppliersModule } from './suppliers/suppliers.module';
import { PurchasesModule } from './purchases/purchases.module';
import { CategoriesModule } from './categories/categories.module';
import { ProductsModule } from './products/products.module';
import { SalesModule } from './sales/sales.module';
import { MarketFeatured } from './marketplace-config/featured/market-featured.entity';
import { MarketplaceConfigModule } from './marketplace-config/marketplace-config.module';
import { Material } from './materials/entities/material.entity';
import { MaterialImage } from './materials/entities/material-image.entity';
import { Activity } from './materials/entities/activity.entity';
import { MaterialT } from './materials-t/entities/material-t.entity';
import { CompositionOne } from './materials-t/entities/material-composition.entity';
import { Supplier } from './suppliers/entities/supplier.entity';
import { PurchaseRecord } from './purchases/entities/purchase-record.entity';
import { PurchaseInvoice } from './payables/entities/purchase-invoice.entity';
import { SupplierPayment } from './payables/entities/supplier-payment.entity';
import { SellerSetting } from './sales/entities/seller-setting.entity';
import { LoyaltySetting } from './loyalty/entities/loyalty-setting.entity';
import { LoyaltyAccount } from './loyalty/entities/loyalty-account.entity';
import { LoyaltyMovement } from './loyalty/entities/loyalty-movement.entity';
import { LoyaltyModule } from './loyalty/loyalty.module';
import { LotAllocation } from './lots/entities/lot-allocation.entity';
import { LotsModule } from './lots/lots.module';
import { PayablesModule } from './payables/payables.module';
import { Category } from './categories/entities/category.entity';
import { InventoryMovement } from './inventory-movements/entities/inventory-movement.entity';
import { Product } from './products/entities/product.entity';
import { ProductComposition } from './products/entities/product-composition.entity';
import { CompositionTwo } from './products/entities/composition-two.entity';
import { CompositionThree } from './products/entities/composition-three.entity';
import { ProductProduction } from './products/entities/product-production.entity';
import { ProductionPlan } from './production-plans/entities/production-plan.entity';
import { ProductionPlansModule } from './production-plans/production-plans.module';
import { Sale } from './sales/entities/sale.entity';
import { MarketplaceConfig } from './marketplace-config/entities/marketplace-config.entity';
import { AuthModule } from './auth/auth.module';
import { BusinessParamsModule } from './config/business-params.module';
import { InventoryMovementsModule } from './inventory-movements/inventory-movements.module';
import { CustomersModule } from './customers/customers.module';
import { Customer } from './customers/entities/customer.entity';
import { UsageCountersModule } from './usage-counters/usage-counters.module';
import { TrainingSessionsModule } from './training-sessions/training-sessions.module';
import { TrainingSession } from './training-sessions/entities/training-session.entity';
import { UsageCounter } from './usage-counters/entities/usage-counter.entity';
import { OrdersModule } from './orders/orders.module';
import { CreditModule } from './credit/credit.module';
import { CreditAccount } from './credit/entities/credit-account.entity';
import { Receivable } from './credit/entities/receivable.entity';
import { ReceivablePayment } from './credit/entities/receivable-payment.entity';
import { ReceivableVoucher } from './credit/entities/receivable-voucher.entity';
import { CreditSettings } from './credit/entities/credit-settings.entity';
import { WarehousesModule } from './warehouses/warehouses.module';
import { Order } from './orders/entities/order.entity';
import { Warehouse } from './warehouses/entities/warehouse.entity';
import { WarehouseLocation } from './warehouses/entities/warehouse-location.entity';
import { StockTransfer } from './warehouses/entities/stock-transfer.entity';
import { PhysicalCount } from './warehouses/entities/physical-count.entity';
import { OrderPayment } from './orders/entities/order-payment.entity';
import { OrderSettings } from './orders/entities/order-settings.entity';
import { TenantBranding } from './tenant-branding/entities/tenant-branding.entity';
import { TenantBrandingModule } from './tenant-branding/tenant-branding.module';
import { BusinessModulesModule } from './business-modules/business-modules.module';
import { TenantModules } from './business-modules/entities/tenant-modules.entity';
import { DiningModule } from './dining/dining.module';
import { PaymentReferencesModule } from './payment-references/payment-references.module';
import { OnlinePaymentsModule } from './online-payments/online-payments.module';
import { EinvoicingModule } from './einvoicing/einvoicing.module';
import { BillingProfileModule } from './billing-profile/billing-profile.module';
import { TenantPaymentAccount } from './online-payments/tenant-payment-account.entity';
import { DiningTable } from './dining/entities/dining-table.entity';
import { TableReservation } from './dining/entities/table-reservation.entity';
import { DiningSettingsEntity } from './dining/entities/dining-settings.entity';
import { BarcodesModule } from './barcodes/barcodes.module';
import { ItemBarcode } from './barcodes/entities/item-barcode.entity';
import { FeedbackModule } from './feedback/feedback.module';
import { CombosModule } from './combos/combos.module';
import { PromotionsModule } from './promotions/promotions.module';
import { Promotion } from './promotions/entities/promotion.entity';
import { Combo } from './combos/entities/combo.entity';
import { ComboComponent } from './combos/entities/combo-component.entity';
import { ComboAssembly } from './combos/entities/combo-assembly.entity';
import { MarketplaceItemStat } from './marketplace-config/entities/marketplace-item-stat.entity';
import { PlatformSetting } from './marketplace-config/entities/platform-setting.entity';
import { ProductReviewsModule } from './product-reviews/product-reviews.module';
import { ProductReview } from './product-reviews/entities/product-review.entity';
import { SupplierLink } from './orders/supplier-links/supplier-link.entity';
import { Collection } from './collections/collection.entity';
import { CollectionsModule } from './collections/collections.module';
import { PaymentMethodConfig } from './cash/entities/payment-method.entity';
import { CashSession } from './cash/entities/cash-session.entity';
import { CashMovement } from './cash/entities/cash-movement.entity';
import { CashCut } from './cash/entities/cash-cut.entity';
import { CashModule } from './cash/cash.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),

    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: +process.env.DB_PORT,
      database: process.env.DB_NAME,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      schema: 'manufacturing',
      entities: [Material, MaterialImage, Activity, MaterialT, CompositionOne, Supplier, PurchaseRecord, Category, InventoryMovement, Product, ProductComposition, CompositionTwo, CompositionThree, ProductProduction, ProductionPlan, Sale, Customer, MarketplaceConfig, UsageCounter, TrainingSession, Order, Warehouse, WarehouseLocation, StockTransfer, PhysicalCount, CreditAccount, Receivable, ReceivablePayment, ReceivableVoucher, CreditSettings, OrderPayment, OrderSettings, TenantBranding, Combo, ComboComponent, ComboAssembly, Promotion, MarketplaceItemStat, GiftCard, GiftCardMovement, PlatformSetting, MarketFeatured, ItemBarcode, TenantModules, DiningTable, TableReservation, DiningSettingsEntity, TenantPaymentAccount, ProductReview, SupplierLink, Collection, PaymentMethodConfig, CashSession, CashMovement, CashCut, PurchaseInvoice, SupplierPayment, SellerSetting, LoyaltySetting, LoyaltyAccount, LoyaltyMovement, LotAllocation, InventoryDocument, InventoryReason, PriceList, PriceListItem, CustomerPricing, WithholdingConcept],
      synchronize: true,
      ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
      extra: {
        options: '-c search_path=manufacturing,public',
      },
    }),
    AuthModule,
    // InOut en sitio: licencia firmada (en la nube no hace nada)
    OnpremLicenseModule,
    // Repuestos para los técnicos de Magenta
    MagentaPartsModule,
    EcosystemMetricsModule,
    TenantBrandingModule,
    BusinessModulesModule,
    DiningModule,
    CollectionsModule,
    CashModule,
    PaymentReferencesModule,
    OnlinePaymentsModule,
    EinvoicingModule,
    BillingProfileModule,
    CombosModule,
    BarcodesModule,
    PromotionsModule,
    BusinessParamsModule,
    MaterialsModule,
    MaterialsTModule, 
    TasksModule,
    CommonModule,
    PeriodsModule,
    CustomerParametersPeriodsModule,
    SuppliersModule,
    PurchasesModule,
    PayablesModule,
    LoyaltyModule,
    LotsModule,
    InventoryDocumentsModule,
    PriceListsModule,
    WithholdingsModule,
    CategoriesModule,
    ProductsModule,
    ProductionPlansModule,
    InventoryMovementsModule,
    SalesModule,
    CustomersModule,
    MarketplaceConfigModule,
    UsageCountersModule,
    TrainingSessionsModule,
    OrdersModule,
    WarehousesModule,
    CreditModule,
    DashboardModule,
    FeedbackModule,
    ProductReviewsModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).forRoutes('*');
  }
}