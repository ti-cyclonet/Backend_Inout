import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BusinessModulesModule } from '../business-modules/business-modules.module';
import { WithholdingConcept } from './entities/withholding-concept.entity';
import { WithholdingsController } from './withholdings.controller';
import { WithholdingsService } from './withholdings.service';

@Module({
  imports: [TypeOrmModule.forFeature([WithholdingConcept]), BusinessModulesModule],
  controllers: [WithholdingsController],
  providers: [WithholdingsService],
  exports: [WithholdingsService],
})
export class WithholdingsModule {}
