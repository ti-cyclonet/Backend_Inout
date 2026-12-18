import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BusinessModulesModule } from '../business-modules/business-modules.module';
import { LotsModule } from '../lots/lots.module';
import { InventoryDocument } from './entities/inventory-document.entity';
import { InventoryReason } from './entities/inventory-reason.entity';
import { InventoryDocumentsController } from './inventory-documents.controller';
import { InventoryDocumentsService } from './inventory-documents.service';

@Module({
  imports: [TypeOrmModule.forFeature([InventoryDocument, InventoryReason]), LotsModule, BusinessModulesModule],
  controllers: [InventoryDocumentsController],
  providers: [InventoryDocumentsService],
})
export class InventoryDocumentsModule {}
