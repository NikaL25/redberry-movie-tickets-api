import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Module({ imports: [CatalogModule], controllers: [SessionsController], providers: [SessionsService] })
export class SessionsModule {}
