import { BusinessModulesModule } from '../business-modules/business-modules.module';
import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentMethodConfig } from './entities/payment-method.entity';
import { CashSession } from './entities/cash-session.entity';
import { CashMovement } from './entities/cash-movement.entity';
import { CashCut } from './entities/cash-cut.entity';
import { CashController } from './cash.controller';
import { CashService } from './cash.service';

/** Global: ventas, cartera y pedidos lo usan para validar el medio y asignar la caja. */
@Global()
@Module({
  imports: [BusinessModulesModule, TypeOrmModule.forFeature([PaymentMethodConfig, CashSession, CashMovement, CashCut])],
  controllers: [CashController],
  providers: [CashService],
  exports: [CashService],
})
export class CashModule {}
