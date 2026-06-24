import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AssessmentModule } from './assessment/assessment.module';
import { DatabaseModule } from './database/database.module';
import { ClientsModule } from './clients/clients.module';
import { StorageModule } from './storage/storage.module';

@Module({
  imports: [ConfigModule.forRoot(), DatabaseModule, StorageModule, ClientsModule, AssessmentModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
