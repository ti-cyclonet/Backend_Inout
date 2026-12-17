import { BusinessModulesModule } from '../business-modules/business-modules.module';
import { LotsModule } from '../lots/lots.module';
import { Module } from '@nestjs/common';
import { DiningModule } from '../dining/dining.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { OrdersMarketplaceController } from './orders-marketplace.controller';
import { Order } from './entities/order.entity';
import { Product } from '../products/entities/product.entity';
import { InventoryMovement } from '../inventory-movements/entities/inventory-movement.entity';
import { UsageCountersModule } from '../usage-counters/usage-counters.module';
import { CreditModule } from '../credit/credit.module';
import { OrderPayment } from './entities/order-payment.entity';
import { OrderSettings } from './entities/order-settings.entity';
import { OrderPaymentsService } from './order-payments.service';
import { OrderAutomationService } from './order-automation.service';
import { ShotraDeliveryService } from './shotra-delivery.service';
import { TenantBrandingModule } from '../tenant-branding/tenant-branding.module';
import { MarketplaceConfigModule } from '../marketplace-config/marketplace-config.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { GiftCard, GiftCardMovement } from './gift-cards/gift-card.entity';
import { GiftCardsService } from './gift-cards/gift-cards.service';
import { GiftCardsController, GiftCardsMarketplaceController } from './gift-cards/gift-cards.controller';
import { PaymentReferencesModule } from '../payment-references/payment-references.module';
import { ProductsModule } from '../products/products.module';
import { SupplierLink } from './supplier-links/supplier-link.entity';
import { SupplierLinksService } from './supplier-links/supplier-links.service';
import { SupplierLinksController } from './supplier-links/supplier-links.controller';


@Module({
  imports: [LotsModule, BusinessModulesModule, PaymentReferencesModule, 
    TypeOrmModule.forFeature([Order, Product, InventoryMovement, OrderPayment, OrderSettings, GiftCard, GiftCardMovement, SupplierLink]),
    ProductsModule,
    UsageCountersModule,
    CreditModule,
    MarketplaceConfigModule,
    CloudinaryModule,
    PromotionsModule,
    DiningModule,
    TenantBrandingModule,
  ],
  controllers: [OrdersMarketplaceController, OrdersController, GiftCardsMarketplaceController, GiftCardsController, SupplierLinksController],
  providers: [OrdersService, OrderPaymentsService, OrderAutomationService, ShotraDeliveryService, GiftCardsService, SupplierLinksService],
  exports: [OrdersService, OrderPaymentsService],
})
export class OrdersModule {}
