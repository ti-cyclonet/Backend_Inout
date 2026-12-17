import { BusinessModulesModule } from '../business-modules/business-modules.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LoyaltySetting } from './entities/loyalty-setting.entity';
import { LoyaltyAccount } from './entities/loyalty-account.entity';
import { LoyaltyMovement } from './entities/loyalty-movement.entity';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyController } from './loyalty.controller';

@Module({
  imports: [BusinessModulesModule, TypeOrmModule.forFeature([LoyaltySetting, LoyaltyAccount, LoyaltyMovement])],
  controllers: [LoyaltyController],
  providers: [LoyaltyService],
  exports: [LoyaltyService],
})
export class LoyaltyModule {}
