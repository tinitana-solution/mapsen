import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { OpticalTopologyValidatorService } from '../optical-topology-validator/optical-topology-validator.service.js';
import { CreateOpticalConnectionDto } from './dto/create-optical-connection.dto.js';
import { UpdateOpticalConnectionDto } from './dto/update-optical-connection.dto.js';
import { CreateFiberLinkDto } from './dto/create-fiber-link.dto.js';
import { CreateFiberSpliceDto } from './dto/create-fiber-splice.dto.js';
import { CreateFiberSplitterRouteDto } from './dto/create-fiber-splitter-route.dto.js';
import { CreateOrderedIntegrationDto } from './dto/create-ordered-integration.dto.js';
import { orderedGroups } from './ordered-integration.js';
import { ConnectionsTableService, MAX_FIBERS_PER_PORT, boxPortLabel, splitterPortNumber } from '../cables/connections-table.service.js';

// Extremo de un hilo dentro de un dispositivo (enlaces hilo → puerto de la tabla de conexiones).
export const FIBER_ENTITY = 'FIBER';

const CONNECTION_INCLUDE = {
  sourceTermination: true,
  targetTermination: true,
  sourceFiber: { select: { id: true, number: true, color: true, label: true } },
  targetFiber: { select: { id: true, number: true, color: true, label: true } },
} as const;

@Injectable()
export class OpticalConnectionsService {
  constructor(
    private prisma: PrismaService,
    private topologyValidator: OpticalTopologyValidatorService,
    private connectionsTable: ConnectionsTableService,
  ) {}

  async createOrderedIntegration(dto: CreateOrderedIntegrationDto) {
    if (dto.inputCableId === dto.outputCableId) throw new BadRequestException('Selecciona dos cables diferentes.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dto.deviceId}, 0))::text`;
      const box = await tx.box.findFirst({ where: { id: dto.deviceId, deletedAt: null, type: 'MANGA', mangaType: 'DISTRIBUCION' } });
      if (!box) throw new NotFoundException('Selecciona una manga de distribución activa.');
      const links = await tx.cableConnection.findMany({
        where: { elementType: 'MANGA', elementId: box.id, cableId: { in: [dto.inputCableId, dto.outputCableId] }, cable: { deletedAt: null, projectId: box.projectId } },
      });
      if (links.length !== 2) throw new BadRequestException('Ambos cables deben llegar a la manga y pertenecer al mismo proyecto.');
      const fibersFor = async (cableId: string) => {
        const link = links.find(item => item.cableId === cableId)!;
        const fibers = await tx.fiber.findMany({ where: { cableId, deletedAt: null, number: { gte: link.fiberFrom, lte: link.fiberTo }, cable: { deletedAt: null } }, orderBy: { number: 'asc' } });
        if (fibers.length !== link.fiberTo - link.fiberFrom + 1) throw new BadRequestException('Falta inventario de hilos en uno de los cables.');
        return fibers;
      };
      const input = await fibersFor(dto.inputCableId);
      const output = await fibersFor(dto.outputCableId);
      const groups = orderedGroups(input, output);
      const ids = [...input, ...output].map(fiber => fiber.id);
      const occupied = await tx.opticalConnection.findFirst({ where: { deletedAt: null, OR: [
        { sourceTermination: { boxId: box.id }, sourceFiberId: { in: ids } },
        { targetTermination: { boxId: box.id }, targetFiberId: { in: ids } },
        { sourceTermination: { boxId: box.id, entityType: 'FIBER', entityId: { in: ids } } },
        { targetTermination: { boxId: box.id, entityType: 'FIBER', entityId: { in: ids } } },
      ] } });
      if (occupied) throw new ConflictException('Hay hilos con conexiones en esta manga. Libéralos o utiliza la conexión manual.');
      let nextCode = 1;
      for (const group of groups) {
        let code: string;
        do { code = `${box.code}-SPL-AUTO-${nextCode++}`; } while (await tx.splitter.findUnique({ where: { code_projectId: { code, projectId: box.projectId } } }));
        const count = group.ratio === '1:8' ? 8 : 16;
        const splitter = await tx.splitter.create({ data: { projectId: box.projectId, boxId: box.id, code, ratio: group.ratio, splitterType: 'BALANCED', inputCount: 1, outputCount: count, ports: { create: [
          { portType: 'INPUT', number: 1 }, ...Array.from({ length: count }, (_, index) => ({ portType: 'OUTPUT', number: index + 1 })),
        ] } }, include: { ports: true } });
        const connect = async (fiberId: string, port: typeof splitter.ports[number]) => {
          const source = await tx.opticalTermination.findFirst({ where: { boxId: box.id, entityType: 'FIBER', entityId: fiberId } }) ?? await tx.opticalTermination.create({ data: { boxId: box.id, type: 'FIBER_END', entityType: 'FIBER', entityId: fiberId } });
          const portType = port.portType === 'INPUT' ? 'SPLITTER_INPUT' : 'SPLITTER_OUTPUT';
          const target = await tx.opticalTermination.create({ data: { boxId: box.id, type: portType, entityType: portType, entityId: port.id } });
          await tx.opticalConnection.create({ data: { sourceTerminationId: source.id, targetTerminationId: target.id, sourceFiberId: fiberId, targetFiberId: fiberId, connectionType: 'SPLICE' } });
          await tx.splitterPort.update({ where: { id: port.id }, data: { status: 'USED' } });
        };
        await connect(group.input.id, splitter.ports.find(port => port.portType === 'INPUT')!);
        const ports = splitter.ports.filter(port => port.portType === 'OUTPUT').sort((a, b) => a.number - b.number);
        for (const [index, fiber] of group.outputs.entries()) await connect(fiber.id, ports[index]);
      }
      return { splitters: groups.length, inputs: input.length, outputs: output.length };
    }, { timeout: 30_000 });
  }

  private async resolveTermination(type: string, entityId: string, boxId: string) {
    const existing = await this.prisma.opticalTermination.findFirst({
      where: { entityType: type, entityId },
    });
    if (existing) return existing;

    return this.prisma.opticalTermination.create({
      data: { type, entityType: type, entityId, boxId },
    });
  }

  private setPortStatus(type: string, entityId: string, status: string) {
    // El extremo "hilo" de un enlace hilo→puerto no es un puerto: no tiene estado.
    if (type === FIBER_ENTITY) return Promise.resolve(null);
    if (type === 'ODF_PORT') {
      return this.prisma.odfPort.update({ where: { id: entityId }, data: { status } });
    }
    if (type === 'BOX_PORT') {
      return this.prisma.boxPort.update({ where: { id: entityId }, data: { status } });
    }
    return this.prisma.splitterPort.update({ where: { id: entityId }, data: { status } });
  }

  // Enlace hilo → puerto hecho desde la tabla de conexiones: se guarda como una fusión cuyo origen es
  // el extremo del hilo en ese dispositivo (terminación FIBER) y cuyo destino es el puerto. Un puerto
  // recibe un solo hilo y un hilo entra a un solo puerto de cada dispositivo.
  async createFiberLink(dto: CreateFiberLinkDto) {
    const isOdf = dto.deviceType === 'ODF';
    const device = isOdf
      ? await this.prisma.odf.findUnique({ where: { id: dto.deviceId }, select: { id: true, deletedAt: true } })
      : await this.prisma.box.findUnique({ where: { id: dto.deviceId }, select: { id: true, type: true, deletedAt: true } });
    if (!device || device.deletedAt) throw new NotFoundException('Dispositivo no encontrado');

    const fiber = await this.prisma.fiber.findUnique({ where: { id: dto.fiberId }, include: { cable: { include: { cable: { select: { code: true } } } } } });
    if (!fiber || fiber.deletedAt) throw new BadRequestException('El hilo no existe');
    const covered = await this.prisma.cableConnection.findFirst({
      where: { cableId: fiber.cable.cableId, elementType: dto.deviceType, elementId: dto.deviceId, fiberFrom: { lte: fiber.number }, fiberTo: { gte: fiber.number } },
    });
    if (!covered) throw new BadRequestException(`El hilo ${fiber.number} de ${fiber.cable.cable.code} no llega a este dispositivo.`);

    // Puerto de destino, validando que sea de este dispositivo.
    const separator = dto.terminalKey.indexOf(':');
    const portType = dto.terminalKey.slice(0, separator);
    const portRef = dto.terminalKey.slice(separator + 1);
    let portId: string;
    let portLabel: string;
    // Tipo con el que se guarda la terminación (un puerto de empalme nuevo se guarda como BOX_PORT).
    let storedType = portType;
    if (isOdf) {
      const number = Number(portRef);
      if (portType !== 'ODF_PORT' || !Number.isInteger(number) || number < 1) throw new BadRequestException('Puerto del ODF no válido');
      const port = await this.prisma.odfPort.upsert({
        where: { odfId_number: { odfId: dto.deviceId, number } },
        create: { odfId: dto.deviceId, number },
        update: {},
      });
      portId = port.id;
      portLabel = `Puerto ${number}`;
    } else if (portType === 'BOX_PORT') {
      const port = await this.prisma.boxPort.findUnique({ where: { id: portRef } });
      if (!port || port.deletedAt || port.boxId !== dto.deviceId) throw new BadRequestException('El puerto no es de esta caja');
      portId = port.id;
      portLabel = boxPortLabel(port);
    } else if (portType === 'BOX_PORT_NUMBER') {
      // Posición de empalme directo de una manga: se crea la primera vez que se usa. Una manga de
      // distribución también puede empalmar entrada → salida sin utilizar el splitter.
      const number = Number(portRef);
      const box = await this.prisma.box.findUnique({ where: { id: dto.deviceId }, select: { type: true, mangaType: true, capacity: true } });
      if (box?.type !== 'MANGA' || !Number.isInteger(number) || number < 1 || number > (box.capacity ?? 0)) {
        throw new BadRequestException('Puerto de empalme no válido');
      }
      const port = await this.prisma.boxPort.upsert({
        where: { boxId_number: { boxId: dto.deviceId, number } },
        create: { boxId: dto.deviceId, number, type: 'EMPALME' },
        update: { deletedAt: null },
      });
      portId = port.id;
      portLabel = boxPortLabel(port);
      storedType = 'BOX_PORT';
    } else if (portType === 'SPLITTER_INPUT' || portType === 'SPLITTER_OUTPUT') {
      const port = await this.prisma.splitterPort.findUnique({ where: { id: portRef }, include: { splitter: true } });
      if (!port || port.splitter.deletedAt || port.splitter.boxId !== dto.deviceId) throw new BadRequestException('El puerto de splitter no es de esta caja');
      portId = port.id;
      portLabel = `${port.splitter.code} · Puerto ${splitterPortNumber(port)}`;
    } else {
      throw new BadRequestException('Tipo de puerto no válido');
    }

    const deviceScope = isOdf ? { odfId: dto.deviceId } : { boxId: dto.deviceId };
    const active = await this.prisma.opticalConnection.findMany({
      where: { deletedAt: null, sourceTermination: { entityType: FIBER_ENTITY, ...deviceScope } },
      include: { sourceTermination: true, targetTermination: true, targetFiber: { select: { number: true } } },
    });
    if (active.some((c) => c.sourceTermination.entityId === fiber.id)) {
      throw new ConflictException(`El hilo ${fiber.number} ya está en otro puerto de este dispositivo. Quítalo primero.`);
    }
    // Un puerto de empalme une hasta dos hilos. En un splitter, cada extremo físico (entrada o salida)
    // recibe exactamente un hilo; el reparto entre entrada y salidas lo realiza el splitter internamente.
    const sheet = await this.connectionsTable.build(dto.deviceType as 'ODF' | 'MANGA' | 'NAP', dto.deviceId, isOdf ? (await this.prisma.odf.findUnique({ where: { id: dto.deviceId }, select: { capacity: true } }))?.capacity : null);
    const sheetKey = isOdf ? `ODF_PORT:${Number(portRef)}` : `${storedType}:${portId}`;
    const onPort = sheet.terminals.find((t) => t.key === sheetKey)?.fibers.filter((f) => f.fiberId !== fiber.id) ?? [];
    const portCapacity = storedType === 'SPLITTER_INPUT' || storedType === 'SPLITTER_OUTPUT' ? 1 : MAX_FIBERS_PER_PORT;
    if (onPort.length >= portCapacity) {
      const detail = onPort.map((f) => `${f.cableCode} hilo ${f.number}`).join(' y ');
      throw new ConflictException(
        portCapacity === 1
          ? `${portLabel} ya tiene su hilo conectado (${detail}). Quítalo primero.`
          : `${portLabel} ya une dos hilos (${detail}). Quita uno primero.`,
      );
    }

    const termination = (entityType: string, entityId: string) =>
      this.prisma.opticalTermination.findFirst({ where: { entityType, entityId, ...deviceScope } }).then(
        (existing) => existing ?? this.prisma.opticalTermination.create({ data: { type: entityType === FIBER_ENTITY ? 'FIBER_END' : entityType, entityType, entityId, ...deviceScope } }),
      );
    const [source, target] = await Promise.all([termination(FIBER_ENTITY, fiber.id), termination(storedType, portId)]);

    const connection = await this.prisma.opticalConnection.create({
      data: { sourceTerminationId: source.id, targetTerminationId: target.id, sourceFiberId: fiber.id, targetFiberId: fiber.id, connectionType: 'SPLICE' },
      include: CONNECTION_INCLUDE,
    });
    await this.setPortStatus(storedType, portId, 'USED');
    await this.syncBoxOccupancyForTypes([{ type: storedType, entityId: portId }]);
    return connection;
  }

  private async syncBoxOccupancyForTypes(references: { type: string; entityId: string }[]) {
    const boxPortIds = references.filter((reference) => reference.type === 'BOX_PORT').map((reference) => reference.entityId);
    if (boxPortIds.length === 0) return;

    const ports = await this.prisma.boxPort.findMany({
      where: { id: { in: boxPortIds } },
      select: { boxId: true },
    });
    const boxIds = [...new Set(ports.map((port) => port.boxId))];
    await Promise.all(boxIds.map(async (boxId) => {
      const usedPorts = await this.prisma.boxPort.count({
        where: { boxId, deletedAt: null, status: { in: ['USED', 'RESERVED'] } },
      });
      return this.prisma.box.update({ where: { id: boxId }, data: { usedPorts } });
    }));
  }

  // El hilo debe llegar a esta caja: o algún cable conectado a ella lo cubre en su rango (lo normal,
  // se conecta solo al trazar), o fue asignado a uno de sus puertos por el método anterior.
  private async assertFiberAtBox(fiberId: string, box: { id: string; type: string }, side: string) {
    const fiber = await this.prisma.fiber.findUnique({ where: { id: fiberId } });
    if (!fiber || fiber.deletedAt) throw new BadRequestException(`El hilo de ${side} no existe`);
    const covered = await this.prisma.cableConnection.findFirst({
      where: { cableId: fiber.cableId, elementType: box.type, elementId: box.id, fiberFrom: { lte: fiber.number }, fiberTo: { gte: fiber.number } },
    });
    if (covered) return fiber;
    const terminations = await this.prisma.opticalTermination.findMany({ where: { boxId: box.id }, select: { id: true } });
    const assigned = await this.prisma.fiberSegment.findFirst({
      where: {
        fiberId,
        status: 'ACTIVE',
        OR: [{ startTerminationId: { in: terminations.map((t) => t.id) } }, { endTerminationId: { in: terminations.map((t) => t.id) } }],
      },
    });
    if (!assigned) throw new BadRequestException(`El hilo ${fiber.number} de ${side} no llega a esta caja: ningún cable conectado a ella lo cubre.`);
    return fiber;
  }

  async create(dto: CreateOpticalConnectionDto) {
    const box = await this.prisma.box.findUnique({
      where: { id: dto.boxId },
      select: { id: true, type: true, mangaType: true, deletedAt: true },
    });
    if (!box || box.deletedAt) throw new NotFoundException('Caja no encontrada');

    // Las mangas de categoría normal (distribución normal, paso y empalme) no exponen puertos
    // físicos ni splitters: solo admiten empalmes directos hilo → hilo.
    const normalCategory =
      box.type === 'MANGA' && ['DISTRIBUCION_NORMAL', 'PASO', 'EMPALME'].includes(box.mangaType ?? '');
    if (normalCategory && (dto.sourceType === 'BOX_PORT' || dto.targetType === 'BOX_PORT')) {
      throw new BadRequestException('Esta manga no tiene puertos ni splitters: usa un empalme directo entre hilos.');
    }

    // Un extremo "hilo" aporta su propio id de fibra aunque el dto no traiga sourceFiberId/targetFiberId.
    const sourceFiberId = dto.sourceFiberId ?? (dto.sourceType === FIBER_ENTITY ? dto.sourceId : null);
    const targetFiberId = dto.targetFiberId ?? (dto.targetType === FIBER_ENTITY ? dto.targetId : null);

    // Un empalme debe unir dos fibras distintas (no el mismo hilo consigo mismo).
    if (dto.sourceType === FIBER_ENTITY && dto.targetType === FIBER_ENTITY) {
      const [sourceFiber, targetFiber] = await Promise.all([
        this.prisma.fiber.findUnique({ where: { id: sourceFiberId! } }),
        this.prisma.fiber.findUnique({ where: { id: targetFiberId! } }),
      ]);
      if (!sourceFiber || !targetFiber) throw new BadRequestException('El hilo de origen o destino no existe');
      if (
        sourceFiber.id === targetFiber.id ||
        (sourceFiber.cableId === targetFiber.cableId && sourceFiber.number === targetFiber.number)
      ) {
        throw new BadRequestException('El empalme debe unir dos fibras distintas.');
      }
    }

    if (dto.sourceFiberId) await this.assertFiberAtBox(dto.sourceFiberId, box, 'origen');
    if (dto.targetFiberId) await this.assertFiberAtBox(dto.targetFiberId, box, 'destino');

    const source = await this.resolveTermination(dto.sourceType, dto.sourceId, dto.boxId);
    const target = await this.resolveTermination(dto.targetType, dto.targetId, dto.boxId);

    await this.topologyValidator.validateNoCycles(source.id, target.id);
    await this.topologyValidator.validateTerminationAvailability(source.id);
    await this.topologyValidator.validateTerminationAvailability(target.id);

    const connection = await this.prisma.opticalConnection.create({
      data: {
        sourceTerminationId: source.id,
        targetTerminationId: target.id,
        sourceFiberId,
        targetFiberId,
        connectionType: dto.connectionType ?? 'SPLICE',
        lossDb: dto.lossDb,
        notes: dto.notes,
      },
      include: CONNECTION_INCLUDE,
    });

    await Promise.all([
      this.setPortStatus(dto.sourceType, dto.sourceId, 'USED'),
      this.setPortStatus(dto.targetType, dto.targetId, 'USED'),
    ]);
    await this.syncBoxOccupancyForTypes([
      { type: dto.sourceType, entityId: dto.sourceId },
      { type: dto.targetType, entityId: dto.targetId },
    ]);

    return connection;
  }

  // Un mapeo de continuidad no es un puerto físico: registra directamente qué hilo que entra en la
  // manga continúa por cuál hilo que sale. De esta manera una manga puede tener tantos mapeos como
  // fibras, sin depender de su capacidad de puertos de empalme.
  async createFiberSplice(dto: CreateFiberSpliceDto) {
    if (dto.sourceFiberId === dto.targetFiberId) {
      throw new BadRequestException('Un hilo no puede conectarse consigo mismo. Elige otro hilo de salida.');
    }
    const box = await this.prisma.box.findUnique({ where: { id: dto.deviceId }, select: { id: true, type: true, deletedAt: true } });
    if (!box || box.deletedAt || box.type !== 'MANGA') throw new NotFoundException('Manga no encontrada');

    await this.assertFiberAtBox(dto.sourceFiberId, box, 'entrada');
    await this.assertFiberAtBox(dto.targetFiberId, box, 'salida');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dto.deviceId}, 0))::text`;
      // Un mismo hilo físico se ve una vez por cada lado de la manga. Por ello la entrada y la salida
      // son extremos lógicos independientes: un azul de Entradas puede ir a verde, y el azul de
      // Salidas todavía puede recibir otra entrada. Solo se prohíbe repetir el mismo extremo.
      const [sourceUsed, targetUsed] = await Promise.all([
        tx.opticalConnection.findFirst({
          where: {
            deletedAt: null,
            sourceTermination: { entityType: FIBER_ENTITY, boxId: dto.deviceId, entityId: dto.sourceFiberId },
            targetTermination: { entityType: FIBER_ENTITY, boxId: dto.deviceId },
          },
          select: { id: true },
        }),
        tx.opticalConnection.findFirst({
          where: {
            deletedAt: null,
            sourceTermination: { entityType: FIBER_ENTITY, boxId: dto.deviceId },
            targetTermination: { entityType: FIBER_ENTITY, boxId: dto.deviceId, entityId: dto.targetFiberId },
          },
          select: { id: true },
        }),
      ]);
      if (sourceUsed) throw new ConflictException('Este hilo de entrada ya está conectado a una salida.');
      if (targetUsed) throw new ConflictException('Este hilo de salida ya recibe una entrada.');

      const fiberTermination = async (fiberId: string) => {
        const existing = await tx.opticalTermination.findFirst({ where: { entityType: FIBER_ENTITY, entityId: fiberId, boxId: dto.deviceId } });
        return existing ?? tx.opticalTermination.create({ data: { type: 'FIBER_END', entityType: FIBER_ENTITY, entityId: fiberId, boxId: dto.deviceId } });
      };
      const [source, target] = await Promise.all([fiberTermination(dto.sourceFiberId), fiberTermination(dto.targetFiberId)]);
      return tx.opticalConnection.create({
        data: {
          sourceTerminationId: source.id,
          targetTerminationId: target.id,
          sourceFiberId: dto.sourceFiberId,
          targetFiberId: dto.targetFiberId,
          connectionType: 'DIRECT',
        },
        include: CONNECTION_INCLUDE,
      });
    });
  }

  // La primera ruta alimenta la entrada del splitter; las posteriores solo ocupan una salida libre
  // del mismo splitter. En todos los casos la salida queda orientada SPLITTER_OUTPUT → FIBER.
  async createFiberSplitterRoute(dto: CreateFiberSplitterRouteDto) {
    if (dto.sourceFiberId && dto.sourceFiberId === dto.targetFiberId) {
      throw new BadRequestException('El hilo de entrada y el de salida deben ser distintos.');
    }
    const box = await this.prisma.box.findUnique({ where: { id: dto.deviceId }, select: { id: true, type: true, deletedAt: true } });
    if (!box || box.deletedAt || box.type !== 'MANGA') throw new NotFoundException('Manga no encontrada');

    if (dto.sourceFiberId) await this.assertFiberAtBox(dto.sourceFiberId, box, 'entrada');
    await this.assertFiberAtBox(dto.targetFiberId, box, 'salida');

    const [inputPort, outputPort] = await Promise.all([
      this.prisma.splitterPort.findUnique({ where: { id: dto.splitterInputPortId }, include: { splitter: true } }),
      this.prisma.splitterPort.findUnique({ where: { id: dto.splitterOutputPortId }, include: { splitter: true } }),
    ]);
    if (!inputPort || !outputPort || inputPort.splitter.deletedAt || outputPort.splitter.deletedAt ||
      inputPort.splitter.boxId !== dto.deviceId || outputPort.splitter.boxId !== dto.deviceId ||
      inputPort.splitterId !== outputPort.splitterId || inputPort.portType !== 'INPUT' || outputPort.portType !== 'OUTPUT') {
      throw new BadRequestException('La entrada y la salida seleccionadas no pertenecen al mismo splitter de esta manga.');
    }

    const [targetUsed, inputConnection, outputUsed] = await Promise.all([
      this.prisma.opticalConnection.findFirst({ where: { deletedAt: null, targetTermination: { entityType: FIBER_ENTITY, entityId: dto.targetFiberId, boxId: dto.deviceId } }, select: { id: true } }),
      this.prisma.opticalConnection.findFirst({
        where: { deletedAt: null, targetTermination: { entityType: 'SPLITTER_INPUT', entityId: inputPort.id, boxId: dto.deviceId } },
        include: { sourceTermination: true },
      }),
      this.prisma.opticalConnection.findFirst({ where: { deletedAt: null, sourceTermination: { entityType: 'SPLITTER_OUTPUT', entityId: outputPort.id, boxId: dto.deviceId } }, select: { id: true } }),
    ]);
    if (targetUsed) throw new ConflictException('Este hilo de salida ya recibe una conexión dentro de la manga.');
    if (outputUsed) throw new ConflictException(`La salida ${outputPort.number} del splitter ya tiene un hilo conectado.`);
    if (dto.sourceFiberId) {
      const sourceUsed = await this.prisma.opticalConnection.findFirst({
        where: { deletedAt: null, sourceTermination: { entityType: FIBER_ENTITY, entityId: dto.sourceFiberId, boxId: dto.deviceId } },
        select: { id: true },
      });
      if (sourceUsed) throw new ConflictException('Este hilo de entrada ya tiene una conexión dentro de la manga.');
      if (inputConnection) throw new ConflictException('La entrada del splitter ya tiene un hilo conectado.');
    } else if (!inputConnection || inputConnection.sourceTermination.entityType !== FIBER_ENTITY) {
      throw new ConflictException('Primero conecta un hilo de entrada al splitter antes de usar otra salida.');
    }

    return this.prisma.$transaction(async (tx) => {
      const termination = async (entityType: string, entityId: string) => {
        const existing = await tx.opticalTermination.findFirst({ where: { entityType, entityId, boxId: dto.deviceId } });
        return existing ?? tx.opticalTermination.create({ data: { type: entityType === FIBER_ENTITY ? 'FIBER_END' : entityType, entityType, entityId, boxId: dto.deviceId } });
      };
      const [input, output, targetFiber] = await Promise.all([
        termination('SPLITTER_INPUT', inputPort.id),
        termination('SPLITTER_OUTPUT', outputPort.id),
        termination(FIBER_ENTITY, dto.targetFiberId),
      ]);
      const createdInputConnection = dto.sourceFiberId
        ? await (async () => {
            const sourceFiber = await termination(FIBER_ENTITY, dto.sourceFiberId!);
            return tx.opticalConnection.create({
              data: { sourceTerminationId: sourceFiber.id, targetTerminationId: input.id, sourceFiberId: dto.sourceFiberId!, targetFiberId: dto.sourceFiberId!, connectionType: 'SPLICE' },
              include: CONNECTION_INCLUDE,
            });
          })()
        : null;
      const outputConnection = await tx.opticalConnection.create({
        data: { sourceTerminationId: output.id, targetTerminationId: targetFiber.id, sourceFiberId: dto.targetFiberId, targetFiberId: dto.targetFiberId, connectionType: 'SPLICE' },
        include: CONNECTION_INCLUDE,
      });
      await tx.splitterPort.updateMany({
        where: { id: { in: dto.sourceFiberId ? [inputPort.id, outputPort.id] : [outputPort.id] } },
        data: { status: 'USED' },
      });
      return { inputConnection: createdInputConnection, outputConnection };
    });
  }

  // Adaptador para instalaciones que aún llaman al endpoint de "mapeo normal". Una vez que una
  // conexión se registra, la tabla y el motor de continuidad calculan el mapeo desde esa fuente.
  async setNormalMapping(dto: unknown) {
    return this.create(dto as CreateOpticalConnectionDto);
  }

  // Las mangas de empalme con una entrada y una salida enlazan hilos del mismo número.
  async assignCablePorts(cableId: string) {
    const stops = await this.prisma.cableConnection.findMany({
      where: { cableId, elementType: 'MANGA' },
      select: { elementId: true },
    });
    const boxes = await this.prisma.box.findMany({
      where: { id: { in: stops.map((stop) => stop.elementId) }, type: 'MANGA', mangaType: 'EMPALME', deletedAt: null },
      select: { id: true },
    });
    let assignedPorts = 0;
    for (const box of boxes) {
      assignedPorts += await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${box.id}, 0))::text`;
        const cables = await tx.cableConnection.findMany({
          where: { elementType: 'MANGA', elementId: box.id, cable: { deletedAt: null } },
          select: { cableId: true, role: true, fiberFrom: true, fiberTo: true },
        });
        const inputs = cables.filter((cable) => cable.role === 'END');
        const outputs = cables.filter((cable) => cable.role === 'START');
        if (inputs.length !== 1 || outputs.length !== 1 || cables.some((cable) => cable.role === 'PASS')) return 0;
        const input = inputs[0];
        const output = outputs[0];
        const from = Math.max(input.fiberFrom, output.fiberFrom);
        const to = Math.min(input.fiberTo, output.fiberTo);
        if (from > to) return 0;
        const [fibers, connections] = await Promise.all([
          tx.fiber.findMany({
            where: { cableId: { in: [input.cableId, output.cableId] }, number: { gte: from, lte: to }, deletedAt: null, cable: { deletedAt: null } },
            select: { id: true, cableId: true, number: true },
          }),
          tx.opticalConnection.findMany({
            where: { deletedAt: null, sourceTermination: { boxId: box.id } },
            select: { sourceTermination: { select: { entityType: true, entityId: true } }, targetTermination: { select: { entityType: true, entityId: true } } },
          }),
        ]);
        const usedInputs = new Set(connections.filter((item) => item.sourceTermination.entityType === FIBER_ENTITY).map((item) => item.sourceTermination.entityId));
        const usedOutputs = new Set(connections.filter((item) => item.targetTermination.entityType === FIBER_ENTITY).map((item) => item.targetTermination.entityId));
        const inputFibers = new Map(fibers.filter((fiber) => fiber.cableId === input.cableId).map((fiber) => [fiber.number, fiber]));
        const outputFibers = new Map(fibers.filter((fiber) => fiber.cableId === output.cableId).map((fiber) => [fiber.number, fiber]));
        let created = 0;
        for (const [number, source] of inputFibers) {
          const target = outputFibers.get(number);
          if (!target || usedInputs.has(source.id) || usedOutputs.has(target.id)) continue;
          const termination = async (fiberId: string) => {
            const existing = await tx.opticalTermination.findFirst({ where: { boxId: box.id, entityType: FIBER_ENTITY, entityId: fiberId } });
            return existing ?? tx.opticalTermination.create({ data: { boxId: box.id, type: 'FIBER_END', entityType: FIBER_ENTITY, entityId: fiberId } });
          };
          const sourceEnd = await termination(source.id);
          const targetEnd = await termination(target.id);
          await tx.opticalConnection.create({
            data: { sourceTerminationId: sourceEnd.id, targetTerminationId: targetEnd.id, sourceFiberId: source.id, targetFiberId: target.id, connectionType: 'DIRECT' },
          });
          created += 1;
        }
        return created;
      }, { timeout: 20_000 });
    }
    return { cableId, assignedPorts, mode: 'DYNAMIC' };
  }

  // Busca la terminación de un puerto de caja o de splitter, o la crea si es la primera vez que se
  // usa (igual que al registrar una fusión). Permite trazar desde un puerto sin fusión registrada:
  // la continuidad interna de un splitter se descubre sola (ver OpticalContinuityEngineService).
  async findOrCreateTerminationId(entityType: string, entityId: string, boxId: string) {
    if (!['BOX_PORT', 'SPLITTER_INPUT', 'SPLITTER_OUTPUT'].includes(entityType)) {
      throw new BadRequestException('Tipo de terminal no permitido');
    }
    const box = await this.prisma.box.findUnique({ where: { id: boxId } });
    if (!box || box.deletedAt) throw new NotFoundException('Caja no encontrada');
    if (entityType === 'BOX_PORT') {
      const port = await this.prisma.boxPort.findUnique({ where: { id: entityId } });
      if (!port || port.deletedAt || port.boxId !== boxId) throw new BadRequestException('El puerto de caja seleccionado no es válido');
    } else {
      const port = await this.prisma.splitterPort.findUnique({ where: { id: entityId }, include: { splitter: true } });
      if (!port || port.splitter.deletedAt || port.splitter.boxId !== boxId) throw new BadRequestException('El puerto de splitter seleccionado no es válido');
    }
    const termination = await this.resolveTermination(entityType, entityId, boxId);
    return { terminationId: termination.id };
  }

  async findAllForBox(boxId: string) {
    const terminations = await this.prisma.opticalTermination.findMany({
      where: { boxId },
      select: { id: true },
    });
    const terminationIds = terminations.map((t) => t.id);
    if (terminationIds.length === 0) return [];

    return this.prisma.opticalConnection.findMany({
      where: {
        deletedAt: null,
        OR: [
          { sourceTerminationId: { in: terminationIds } },
          { targetTerminationId: { in: terminationIds } },
        ],
      },
      include: CONNECTION_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const connection = await this.prisma.opticalConnection.findUnique({
      where: { id },
      include: CONNECTION_INCLUDE,
    });
    if (!connection || connection.deletedAt) throw new NotFoundException('Conexión no encontrada');
    return connection;
  }

  async update(id: string, dto: UpdateOpticalConnectionDto) {
    await this.findOne(id);
    return this.prisma.opticalConnection.update({
      where: { id },
      data: { status: dto.status, notes: dto.notes },
      include: CONNECTION_INCLUDE,
    });
  }

  async remove(id: string) {
    const connection = await this.findOne(id);

    // Un puerto une hasta dos hilos: solo queda libre si no le queda otra conexión activa.
    const statusAfter = async (terminationId: string) =>
      (await this.prisma.opticalConnection.count({
        where: { id: { not: id }, deletedAt: null, OR: [{ sourceTerminationId: terminationId }, { targetTerminationId: terminationId }] },
      })) > 0 ? 'USED' : 'FREE';
    await Promise.all([
      this.setPortStatus(connection.sourceTermination.entityType, connection.sourceTermination.entityId, await statusAfter(connection.sourceTerminationId)),
      this.setPortStatus(connection.targetTermination.entityType, connection.targetTermination.entityId, await statusAfter(connection.targetTerminationId)),
    ]);
    await this.syncBoxOccupancyForTypes([
      { type: connection.sourceTermination.entityType, entityId: connection.sourceTermination.entityId },
      { type: connection.targetTermination.entityType, entityId: connection.targetTermination.entityId },
    ]);

    return this.prisma.opticalConnection.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'REMOVED' },
    });
  }
}