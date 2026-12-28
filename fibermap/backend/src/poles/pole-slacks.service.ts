import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateBoxSlackDto, UpdateBoxSlackDto } from '../boxes/dto/box-slack.dto.js';

@Injectable()
export class PoleSlacksService {
  constructor(private readonly prisma: PrismaService) {}

  private async pole(id: string) {
    const pole = await this.prisma.pole.findFirst({ where: { id, deletedAt: null } });
    if (!pole) throw new NotFoundException('Poste no encontrado');
    return pole;
  }

  private async cables(id: string) {
    const pole = await this.pole(id);
    // El trazado se almacena como geometría; un cable elegible debe pasar por el poste
    // dentro de la misma tolerancia de conexión, y pertenecer al mismo proyecto.
    return this.prisma.$queryRaw<{ id: string; code: string }[]>`
      SELECT id, code FROM cables
      WHERE "projectId" = ${pole.projectId} AND "deletedAt" IS NULL AND geometry IS NOT NULL
        AND ST_DWithin(geometry::geography, ST_SetSRID(ST_MakePoint(${Number(pole.longitude)}, ${Number(pole.latitude)}), 4326)::geography, 2)
      ORDER BY code`;
  }

  async list(id: string) {
    const cables = await this.cables(id);
    const records = await this.prisma.cableSlack.findMany({ where: { locationType: 'POLE', locationId: id } });
    return { cables, reservations: records.map(record => {
      const cable = cables.find(item => item.id === record.cableId);
      return { id: record.id, cableId: record.cableId, cableCode: cable?.code ?? 'Cable no disponible', available: Boolean(cable), meters: Number(record.meters) };
    }) };
  }

  async map() {
    const records = await this.prisma.cableSlack.findMany({ where: { locationType: 'POLE' }, select: { locationId: true } });
    const ids = [...new Set(records.map(record => record.locationId))];
    return this.prisma.pole.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, code: true, name: true, latitude: true, longitude: true } });
  }

  private meters(value: number) {
    if (!Number.isFinite(value) || value <= 0) throw new BadRequestException('Los metros deben ser un número positivo');
    return value;
  }

  async create(id: string, dto: CreateBoxSlackDto) {
    if (!(await this.cables(id)).some(cable => cable.id === dto.cableId)) throw new BadRequestException('La fibra debe pasar por este poste y pertenecer al mismo proyecto');
    return this.prisma.cableSlack.create({ data: { cableId: dto.cableId, locationType: 'POLE', locationId: id, meters: this.meters(dto.meters) } });
  }

  private async owned(poleId: string, id: string) {
    await this.pole(poleId);
    const record = await this.prisma.cableSlack.findFirst({ where: { id, locationType: 'POLE', locationId: poleId } });
    if (!record) throw new NotFoundException('Reserva no encontrada');
    return record;
  }

  async update(poleId: string, id: string, dto: UpdateBoxSlackDto) {
    const record = await this.owned(poleId, id);
    if (!(await this.cables(poleId)).some((cable) => cable.id === record.cableId)) throw new BadRequestException('La fibra ya no pasa por este poste. Elimina la reserva o corrige el trazado.');
    return this.prisma.cableSlack.update({ where: { id }, data: { meters: this.meters(dto.meters) } });
  }

  async remove(poleId: string, id: string) {
    await this.owned(poleId, id);
    return this.prisma.cableSlack.delete({ where: { id } });
  }
}
