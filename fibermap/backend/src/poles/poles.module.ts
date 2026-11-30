import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PolesController } from './poles.controller.js';
import { PolesService } from './poles.service.js';
import { PoleSlacksService } from './pole-slacks.service.js';

@Module({ imports: [PrismaModule], controllers: [PolesController], providers: [PolesService, PoleSlacksService], exports: [PolesService] })
export class PolesModule {}
