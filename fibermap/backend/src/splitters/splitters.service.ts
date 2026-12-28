import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { UpdateSplitterDto } from './dto/update-splitter.dto.js';
import { CreateSplitterDto } from './dto/create-splitter.dto.js';
import { OpticalConnectionsService } from '../optical-connections/optical-connections.service.js';
import { NAP_MAX_SPLITTER_OUTPUTS, splitterOutputs } from '../domain/network-rules.js';
import type { Prisma } from '@prisma/client';
import { assertNoAssignedSplitterPorts } from './splitter-assignments.js';

@Injectable()
export class SplittersService {
  constructor(
    private prisma: PrismaService,
    private opticalConnections: OpticalConnectionsService,
  ) {}

  async calculateSplitterOccupation(id: string) {
    const splitter = await this.prisma.splitter.findUnique({
      where: { id },
      include: {
        ports: true
      }
    });

    if (!splitter) {
      throw new NotFoundException(`Splitter con ID ${id} no encontrado`);
    }

    const totalPorts = splitter.inputCount + splitter.outputCount;
    const terms = await this.prisma.opticalTermination.findMany({ where: { entityType: { in: ['SPLITTER_INPUT', 'SPLITTER_OUTPUT'] }, entityId: { in: splitter.ports.map((port) => port.id) }, ...(splitter.boxId ? { boxId: splitter.boxId } : {}) }, select: { id: true, entityId: true } });
    const ids = terms.map((term) => term.id);
    const segments = ids.length ? await this.prisma.fiberSegment.findMany({ where: { status: 'ACTIVE', OR: [{ startTerminationId: { in: ids } }, { endTerminationId: { in: ids } }] }, select: { startTerminationId: true, endTerminationId: true } }) : [];
    const active = new Set(segments.flatMap((segment) => [segment.startTerminationId, segment.endTerminationId]));
    const assignedPorts = new Set(terms.filter((term) => active.has(term.id)).map((term) => term.entityId));
    const usedPorts = splitter.ports.filter((port) => port.status === 'USED' || port.status === 'ACTIVE' || assignedPorts.has(port.id)).length;

    let occupationPercentage = 0;
    if (totalPorts > 0) {
      occupationPercentage = (usedPorts / totalPorts) * 100;
      occupationPercentage = Math.round(occupationPercentage * 100) / 100;
    }

    return {
      splitterId: id,
      totalPorts,
      usedPorts,
      occupationPercentage
    };
  }

  // Una manga de distribución puede organizar varios splitters 1:8 o 1:16; cada uno recibe una
  // fibra por su entrada y entrega sus propias salidas. Las mangas de paso/empalme no dividen la
  // señal. Una caja NAP suma como máximo 16 salidas: un 1:16, o uno o dos 1:8. `ignoreSplitterId`
  // excluye al splitter que se está modificando (al ampliarlo de 1:8 a 1:16).
  private async assertRatioAllowed(box: { id: string; type: string; mangaType: string | null }, ratio: string, ignoreSplitterId?: string, db: Prisma.TransactionClient = this.prisma) {
    const others = await db.splitter.findMany({
      where: { boxId: box.id, deletedAt: null, id: ignoreSplitterId ? { not: ignoreSplitterId } : undefined },
      select: { outputCount: true },
    });
    if (box.type === 'MANGA') {
      if (box.mangaType !== 'DISTRIBUCION') {
        throw new BadRequestException('Solo las mangas de distribución pueden tener splitters');
      }
      return;
    }
    const used = others.reduce((sum, splitter) => sum + splitter.outputCount, 0);
    if (used + splitterOutputs(ratio) > NAP_MAX_SPLITTER_OUTPUTS) {
      throw new BadRequestException(
        `Una caja NAP puede tener un splitter 1:16, o uno o dos 1:8 (máximo ${NAP_MAX_SPLITTER_OUTPUTS} salidas). Esta caja ya tiene ${used} salida(s), no cabe un ${ratio}.`,
      );
    }
  }

  // La capacidad de una NAP es la suma de las salidas de sus splitters.
  private async syncNapCapacity(boxId: string, db: Prisma.TransactionClient = this.prisma) {
    const box = await db.box.findUnique({ where: { id: boxId }, select: { type: true } });
    if (box?.type !== 'NAP') return;
    const { _sum } = await db.splitter.aggregate({ where: { boxId, deletedAt: null }, _sum: { outputCount: true } });
    await db.box.update({ where: { id: boxId }, data: { capacity: _sum.outputCount ?? 0 } });
  }

  async create(dto: CreateSplitterDto) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dto.boxId}, 0))::text`;
      const box = await tx.box.findUnique({ where: { id: dto.boxId } });
      if (!box || box.deletedAt) throw new NotFoundException('Caja no encontrada');
      await this.assertRatioAllowed(box, dto.ratio, undefined, tx);
      const outputCount = splitterOutputs(dto.ratio);
      let code = `${box.code}-SPL`;
      for (let n = 2; await tx.splitter.findUnique({ where: { code_projectId: { code, projectId: box.projectId } } }); n++) {
        code = `${box.code}-SPL-${n}`;
      }
      const splitter = await tx.splitter.create({
        data: {
          projectId: box.projectId,
          boxId: box.id,
          code,
          name: dto.name?.trim() || null,
          ratio: dto.ratio,
          splitterType: 'BALANCED',
          inputCount: 1,
          outputCount,
          ports: {
            create: [
              // Crear un splitter solo instala sus puertos libres; nunca crea conexiones ópticas ni
              // asigna hilos. La entrada y cada salida se conectan explícitamente después.
              { portType: 'INPUT', number: 1, status: 'FREE' },
              ...Array.from({ length: outputCount }, (_, i) => ({ portType: 'OUTPUT', number: i + 1, status: 'FREE' })),
            ],
          },
        },
        include: { ports: true },
      });
      await this.syncNapCapacity(box.id, tx);
      return splitter;
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  findAll(query: { boxId?: string } = {}) {
    return this.prisma.splitter.findMany({
      where: { deletedAt: null, boxId: query.boxId, box: { deletedAt: null } },
      include: {
        ports: true,
        box: { select: { id: true, code: true, type: true, mangaType: true, latitude: true, longitude: true } },
      },
    });
  }

  async findOne(id: string) {
    const splitter = await this.prisma.splitter.findUnique({
      where: { id },
      include: { ports: true },
    });
    if (!splitter || splitter.deletedAt) throw new NotFoundException('Splitter no encontrado');
    return splitter;
  }

  async update(id: string, dto: UpdateSplitterDto) {
    const initial = await this.prisma.splitter.findUnique({ where: { id }, select: { boxId: true, deletedAt: true } });
    if (!initial || initial.deletedAt) throw new NotFoundException('Splitter no encontrado');
    return this.prisma.$transaction(async (tx) => {
      if (initial.boxId) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${initial.boxId}, 0))::text`;
      const current = await tx.splitter.findUnique({ where: { id }, include: { ports: true, box: true } });
      if (!current || current.deletedAt) throw new NotFoundException('Splitter no encontrado');

      let outputCount = current.outputCount;
      if (dto.ratio && dto.ratio !== current.ratio) {
        if (current.box) await this.assertRatioAllowed(current.box, dto.ratio, id, tx);
        const target = splitterOutputs(dto.ratio);
        const outputs = current.ports.filter((port) => port.portType === 'OUTPUT');
        if (target > outputs.length) {
          // Ampliación (p. ej. 1:8 → 1:16): se agregan salidas y se conservan las existentes con su estado.
          const last = Math.max(0, ...outputs.map((port) => port.number));
          await tx.splitterPort.createMany({
            data: Array.from({ length: target - last }, (_, i) => ({ splitterId: id, portType: 'OUTPUT', number: last + i + 1 })),
          });
          outputCount = target;
        } else {
          await assertNoAssignedSplitterPorts(tx, current.boxId, current.ports.map((port) => port.id), true);
          if (current.ports.some((p) => p.status !== 'FREE')) {
            throw new BadRequestException('No se puede reducir la relación: el splitter tiene puertos en uso.');
          }
          outputCount = target;
          await tx.splitterPort.deleteMany({ where: { splitterId: id, portType: 'OUTPUT' } });
          await tx.splitterPort.createMany({
            data: Array.from({ length: outputCount }, (_, i) => ({ splitterId: id, portType: 'OUTPUT', number: i + 1 })),
          });
        }
      }

      const updated = await tx.splitter.update({
        where: { id },
        data: {
          code: dto.code,
          name: dto.name,
          ratio: dto.ratio,
          outputCount,
          status: dto.status,
        },
        include: { ports: true, box: { select: { id: true, code: true, latitude: true, longitude: true } } },
      });
      if (current.boxId) await this.syncNapCapacity(current.boxId, tx);
      return updated;
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  // Si el splitter tiene fusiones activas, solo se elimina con `force` (el usuario ya confirmó): se
  // eliminan antes esas fusiones (liberando el puerto del otro extremo), para que no queden
  // conexiones colgando de un splitter que ya no existe.
  async remove(id: string, force = false) {
    const initial = await this.findOne(id);
    return this.prisma.$transaction(async (tx) => {
      if (initial.boxId) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${initial.boxId}, 0))::text`;
      const splitter = await tx.splitter.findUnique({ where: { id }, include: { ports: true } });
      if (!splitter || splitter.deletedAt) throw new NotFoundException('Splitter no encontrado');
      const portIds = splitter.ports.map((port) => port.id);
      await assertNoAssignedSplitterPorts(tx, splitter.boxId, portIds);
      const connections = portIds.length
        ? await tx.opticalConnection.findMany({
            where: {
              deletedAt: null,
              OR: [
                { sourceTermination: { entityType: { in: ['SPLITTER_INPUT', 'SPLITTER_OUTPUT'] }, entityId: { in: portIds } } },
                { targetTermination: { entityType: { in: ['SPLITTER_INPUT', 'SPLITTER_OUTPUT'] }, entityId: { in: portIds } } },
              ],
            },
            select: { id: true },
          })
        : [];
      if (connections.length > 0 && !force) {
        throw new ConflictException(
          `El splitter ${splitter.code} tiene ${connections.length} conexión(es) activa(s). Si lo eliminas, también se eliminarán esas fusiones.`,
        );
      }
      for (const connection of connections) await this.opticalConnections.removeInTransaction(connection.id, tx);
      const removed = await tx.splitter.update({ where: { id }, data: { deletedAt: new Date() } });
      if (splitter.boxId) await this.syncNapCapacity(splitter.boxId, tx);
      return removed;
    }, { timeout: 20_000 });
  }
}
