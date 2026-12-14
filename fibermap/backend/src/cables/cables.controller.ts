import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { CablesService } from './cables.service.js';
import { CreateCableDto } from './dto/create-cable.dto.js';
import { UpdateCableDto } from './dto/update-cable.dto.js';
import { UpdateCableConnectionDto } from './dto/update-cable-connection.dto.js';
import { CableCutService } from './cable-cut.service.js';
import { SplitCableDto } from './dto/split-cable.dto.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ConfirmHistoricalCutDto } from './dto/confirm-historical-cut.dto.js';

@Controller('cables')
export class CablesController {
  constructor(private readonly cablesService: CablesService, private readonly cableCutService: CableCutService) {}

  @Post()
  create(@Body() createCableDto: CreateCableDto) {
    return this.cablesService.create(createCableDto);
  }

  @Get()
  findAll(@Query('projectId') projectId?: string) {
    return this.cablesService.findAll({ projectId });
  }

  @Get('cut-markers')
  cutMarkers() { return this.cableCutService.pendingMarkers(); }

  @Roles('ADMIN', 'OPERATOR')
  @Post('cut-markers/confirm')
  confirmCutMarker(@Body() dto: ConfirmHistoricalCutDto) { return this.cableCutService.confirmHistorical(dto); }

  @Get(':id/inspection')
  inspection(@Param('id') id: string) {
    return this.cablesService.inspection(id);
  }

  @Post(':id/fibers/initialize')
  initializeFibers(@Param('id') id: string) {
    return this.cablesService.initializeFibers(id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.cablesService.findOne(id);
  }

  @Post(':id/reconnect')
  reconnect(@Param('id') id: string) {
    return this.cablesService.reconnect(id);
  }

  @Roles('ADMIN', 'OPERATOR')
  @Post(':id/split')
  split(@Param('id') id: string, @Body() dto: SplitCableDto) { return this.cableCutService.split(id, dto); }

  @Roles('ADMIN', 'OPERATOR')
  @Post(':id/split-preview')
  splitPreview(@Param('id') id: string, @Body() dto: SplitCableDto) { return this.cableCutService.preview(id, dto); }

  @Patch(':id/connections/:connectionId')
  updateConnection(
    @Param('id') id: string,
    @Param('connectionId') connectionId: string,
    @Body() dto: UpdateCableConnectionDto,
  ) {
    return this.cablesService.updateConnection(id, connectionId, dto);
  }

  @Roles('ADMIN', 'OPERATOR')
  @Patch(':id')
  update(@Param('id') id: string, @Body() updateCableDto: UpdateCableDto) {
    return this.cablesService.update(id, updateCableDto);
  }

  @Roles('ADMIN', 'OPERATOR')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.cablesService.remove(id);
  }
}
