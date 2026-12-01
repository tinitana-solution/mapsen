import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type CableSlack } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CENTER_TOLERANCE_METERS } from '../domain/network-rules.js';
import { closestPointOnPath, distanceMeters, snapPathToElements, type LocatedElement } from './cable-geometry.js';
import { positionOnCable, splitCablePath } from './cut-geometry.js';
import { SplitCableDto } from './dto/split-cable.dto.js';
import { planOpticalCut } from './cut-optical-plan.js';
import { pendingCutMarkers } from './cut-markers.js';
import { findHistoricalCutCandidates, identifiableHistoricalCuts } from './historical-cut-candidates.js';
import { ConfirmHistoricalCutDto } from './dto/confirm-historical-cut.dto.js';

@Injectable()
export class CableCutService {
  constructor(private readonly prisma: PrismaService) {}

  async pendingMarkers() {
    const [recorded, candidates] = await Promise.all([
      this.prisma.cableRouteNode.findMany({ where: { nodeType: 'CUT_MARKER', cable: { deletedAt: null } } }),
      findHistoricalCutCandidates(this.prisma),
    ]);
    const inferred = identifiableHistoricalCuts(candidates, recorded).map(item => ({ id: `inferred:${item.leftId}:${item.rightId}`, cableId: item.leftId, nodeId: item.rightId, latitude: item.latitude, longitude: item.longitude, inferred: true }));
    const markers = [...recorded, ...inferred];
    if (!markers.length) return [];
    const cableIds = [...new Set(markers.flatMap(marker => [marker.cableId, marker.nodeId]))];
    const [cables, connections, fibers] = await Promise.all([
      this.prisma.cable.findMany({ where: { id: { in: cableIds }, deletedAt: null }, select: { id: true, code: true, fiberCount: true } }),
      this.prisma.cableConnection.findMany({ where: { cableId: { in: cableIds }, elementType: 'MANGA' }, select: { cableId: true, elementId: true } }),
      this.prisma.fiber.findMany({ where: { cableId: { in: cableIds }, deletedAt: null, cable: { deletedAt: null } }, select: { id: true, cableId: true } }),
    ]);
    const boxIds = [...new Set(connections.map(connection => connection.elementId))];
    const [boxes, links] = boxIds.length ? await Promise.all([
      this.prisma.box.findMany({ where: { id: { in: boxIds }, deletedAt: null, type: 'MANGA', mangaType: 'EMPALME', status: 'ACTIVE' }, select: { id: true, latitude: true, longitude: true } }),
      this.prisma.opticalConnection.findMany({ where: { deletedAt: null, status: 'ACTIVE', connectionType: 'DIRECT', sourceTermination: { entityType: 'FIBER', boxId: { in: boxIds } }, targetTermination: { entityType: 'FIBER', boxId: { in: boxIds } } }, select: { sourceFiberId: true, targetFiberId: true, sourceTermination: { select: { boxId: true } }, targetTermination: { select: { boxId: true } } } }),
    ]) : [[], []];
    const direct = links.flatMap(link => link.sourceFiberId && link.targetFiberId && link.sourceTermination.boxId && link.sourceTermination.boxId === link.targetTermination.boxId ? [{ boxId: link.sourceTermination.boxId, sourceFiberId: link.sourceFiberId, targetFiberId: link.targetFiberId }] : []);
    return pendingCutMarkers(markers, cables, connections, boxes, fibers, direct);
  }

  async confirmHistorical(dto: ConfirmHistoricalCutDto) {
    if (dto.leftCableId === dto.rightCableId) throw new BadRequestException('Selecciona dos tramos diferentes.');
    return this.prisma.$transaction(async tx => {
      const ids = [dto.leftCableId, dto.rightCableId].sort();
      await tx.$queryRaw`SELECT id FROM cables WHERE id IN (${ids[0]}, ${ids[1]}) AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`;
      const existing = await tx.cableRouteNode.findFirst({ where: { nodeType: 'CUT_MARKER', cableId: dto.leftCableId, nodeId: dto.rightCableId } });
      if (existing) return { id: existing.id };
      const [markers, candidates] = await Promise.all([
        tx.cableRouteNode.findMany({ where: { nodeType: 'CUT_MARKER', cable: { deletedAt: null } } }),
        findHistoricalCutCandidates(tx),
      ]);
      const candidate = identifiableHistoricalCuts(candidates, markers).find(item => item.leftId === dto.leftCableId && item.rightId === dto.rightCableId);
      if (!candidate) throw new ConflictException('Ya no se puede identificar este corte con seguridad. Actualiza el mapa.');
      const created = await tx.cableRouteNode.create({ data: { cableId: candidate.leftId, nodeId: candidate.rightId, nodeType: 'CUT_MARKER', sequence: 0, latitude: candidate.latitude, longitude: candidate.longitude } });
      return { id: created.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
  }

  private async slackPlan(tx: Prisma.TransactionClient, cableId: string, path: { lat: number; lng: number }[], cut: { lat: number; lng: number }, layout: { shared?: { elementId: string; elementType: string }; leftRows: Array<{ elementId: string; elementType: string }>; rightRows: Array<{ elementId: string; elementType: string }> }) {
    const records = await tx.cableSlack.findMany({ where: { cableId } });
    if (!records.length) return [];
    const ids = (type: string) => records.filter(record => record.locationType === type).map(record => record.locationId);
    if (records.some(record => !['BOX', 'POLE', 'ODF'].includes(record.locationType))) throw new BadRequestException('Una reserva tiene un tipo de ubicación desconocido. No se modificó el cable.');
    const [boxes, poles, odfs] = await Promise.all([
      tx.box.findMany({ where: { id: { in: ids('BOX') } }, select: { id: true, code: true, latitude: true, longitude: true } }),
      tx.pole.findMany({ where: { id: { in: ids('POLE') } }, select: { id: true, code: true, latitude: true, longitude: true } }),
      tx.odf.findMany({ where: { id: { in: ids('ODF') } }, select: { id: true, code: true, latitude: true, longitude: true } }),
    ]);
    const locations = new Map<string, { code: string; lat: number; lng: number }>();
    for (const [kind, entries] of [['BOX', boxes], ['POLE', poles], ['ODF', odfs]] as const) for (const entry of entries) locations.set(`${kind}:${entry.id}`, { code: entry.code, lat: Number(entry.latitude), lng: Number(entry.longitude) });
    const cutPosition = positionOnCable(path, cut);
    return records.map(record => {
      const location = locations.get(`${record.locationType}:${record.locationId}`);
      if (!location) throw new BadRequestException('No se encontró la ubicación de una reserva. No se modificó el cable.');
      const position = positionOnCable(path, location);
      const matchesDevice = (device: { elementId: string; elementType: string }) => device.elementId === record.locationId && (device.elementType === 'ODF' ? record.locationType === 'ODF' : record.locationType === 'BOX');
      const atSharedDevice = layout.shared && matchesDevice(layout.shared);
      const linkedLeft = layout.leftRows.some(matchesDevice);
      const linkedRight = layout.rightRows.some(matchesDevice);
      if (record.locationType !== 'POLE' && !atSharedDevice && !linkedLeft && !linkedRight) throw new BadRequestException('Una reserva pertenece a una caja o dispositivo sin conexión a este cable. No se modificó el cable.');
      const side = atSharedDevice ? 'CUT' : linkedLeft ? 'LEFT' : linkedRight ? 'RIGHT' : Math.abs(position - cutPosition) <= 1 ? 'CUT' : position < cutPosition ? 'LEFT' : 'RIGHT';
      return { record, location, side } as { record: CableSlack; location: typeof location; side: 'CUT' | 'LEFT' | 'RIGHT' };
    });
  }

  private async cutLayout(tx: Prisma.TransactionClient, cableId: string, path: { lat: number; lng: number }[], requested: { lat: number; lng: number }, device?: { id: string; type: string }) {
    let geometry = splitCablePath(path, requested, true);
    const connections = await tx.cableConnection.findMany({ where: { cableId }, orderBy: { sequence: 'asc' } });
    const [boxes, odfs] = await Promise.all([
      tx.box.findMany({ where: { id: { in: connections.filter(item => item.elementType !== 'ODF').map(item => item.elementId) }, deletedAt: null } }),
      tx.odf.findMany({ where: { id: { in: connections.filter(item => item.elementType === 'ODF').map(item => item.elementId) }, deletedAt: null } }),
    ]);
    const elements: LocatedElement[] = [
      ...boxes.map(box => ({ id: box.id, kind: box.type as 'MANGA' | 'NAP', code: box.code, name: box.name, lat: Number(box.latitude), lng: Number(box.longitude) })),
      ...odfs.map(odf => ({ id: odf.id, kind: 'ODF' as const, code: odf.code, name: odf.name, lat: Number(odf.latitude), lng: Number(odf.longitude) })),
    ];
    if (elements.length !== connections.length) throw new BadRequestException('Todas las conexiones del cable deben existir. No se modificó el cable.');
    const snapped = snapPathToElements(path, elements, CENTER_TOLERANCE_METERS);
    const vertexByDevice = new Map<string, number>();
    snapped.forEach((item, index) => { if (item.element) vertexByDevice.set(`${item.element.kind}:${item.element.id}`, index); });
    if (vertexByDevice.size !== connections.length) throw new BadRequestException('No se pudieron ubicar todas las conexiones en el trazado. No se modificó el cable.');
    const indices = connections.map(connection => vertexByDevice.get(`${connection.elementType}:${connection.elementId}`));
    if (indices.some((value, index) => value === undefined || (index > 0 && value <= indices[index - 1]!))) throw new BadRequestException('El orden de las conexiones no coincide con el trazado. No se modificó el cable.');
    const chosen = device && elements.find(element => element.id === device.id && element.kind === device.type);
    if (device && (!chosen || distanceMeters(chosen, requested) > 5)) throw new BadRequestException('El dispositivo seleccionado no corresponde al punto del cable.');
    const nearby = chosen ? [chosen] : elements.filter(element => distanceMeters(element, geometry.point) < 1);
    if (nearby.length > 1) throw new BadRequestException('Hay varios dispositivos en el punto de corte. No se modificó el cable.');
    const shared = nearby[0] ? connections.find(connection => connection.elementId === nearby[0].id && connection.elementType === nearby[0].kind) : undefined;
    if (nearby[0] && shared) {
      const index = vertexByDevice.get(`${shared.elementType}:${shared.elementId}`)!;
      geometry = splitCablePath(path, path[index], true);
    }
    const cutBoundary = geometry.edge === 'START' ? 0 : geometry.edge === 'END' ? path.length - 1 : geometry.left.length - 1;
    const leftRows = connections.filter(item => item.id !== shared?.id && vertexByDevice.get(`${item.elementType}:${item.elementId}`)! < cutBoundary);
    const rightRows = connections.filter(item => item.id !== shared?.id && !leftRows.includes(item));
    return { ...geometry, connections, vertexByDevice, leftRows, rightRows, shared };
  }

  async preview(id: string, dto: SplitCableDto) {
    const rows = await this.prisma.$queryRaw<Array<{ geojson: string | null }>>`SELECT ST_AsGeoJSON(geometry) AS geojson FROM cables WHERE id = ${id} AND "deletedAt" IS NULL`;
    if (!rows[0]?.geojson) throw new NotFoundException('Cable no encontrado o sin trazado.');
    const parsed = JSON.parse(rows[0].geojson) as { type: string; coordinates: [number, number][] };
    if (parsed.type !== 'LineString' || !Array.isArray(parsed.coordinates)) throw new BadRequestException('El trazado del cable no es válido.');
    const path = parsed.coordinates.map(([lng, lat]) => ({ lat, lng }));
    if (!!dto.deviceId !== !!dto.deviceType) throw new BadRequestException('Indica el dispositivo completo.');
    const device = dto.deviceId && dto.deviceType ? { id: dto.deviceId, type: dto.deviceType } : undefined;
    const layout = await this.cutLayout(this.prisma, id, path, { lat: dto.latitude, lng: dto.longitude }, device);
    const { point } = layout;
    const plan = await this.slackPlan(this.prisma, id, path, point, layout);
    if (layout.edge && !plan.some(item => item.side === 'CUT')) throw new BadRequestException('En el extremo solo puedes cortar dentro de una reserva ubicada allí.');
    return { latitude: point.lat, longitude: point.lng, reservations: plan.filter(item => item.side === 'CUT').map(item => ({ id: item.record.id, locationCode: item.location.code, locationType: item.record.locationType, meters: item.record.meters.toFixed() })) };
  }

  async split(id: string, dto: SplitCableDto) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ geojson: string | null }>>`SELECT ST_AsGeoJSON(geometry) AS geojson FROM cables WHERE id = ${id} AND "deletedAt" IS NULL FOR UPDATE`;
      const cable = await tx.cable.findUnique({ where: { id }, include: { tubes: { where: { deletedAt: null }, include: { fibers: { where: { deletedAt: null }, orderBy: { number: 'asc' } } } } } });
      if (!cable || cable.deletedAt || !rows[0]?.geojson) throw new NotFoundException('Cable no encontrado o sin trazado.');
      const parsed = JSON.parse(rows[0].geojson) as { type: string; coordinates: [number, number][] };
      if (parsed.type !== 'LineString' || !Array.isArray(parsed.coordinates)) throw new BadRequestException('El trazado del cable no es válido.');
      const path = parsed.coordinates.map(([lng, lat]) => ({ lat, lng }));
      if (!!dto.deviceId !== !!dto.deviceType) throw new BadRequestException('Indica el dispositivo completo.');
      const device = dto.deviceId && dto.deviceType ? { id: dto.deviceId, type: dto.deviceType } : undefined;
      const layout = await this.cutLayout(tx, id, path, { lat: dto.latitude, lng: dto.longitude }, device);
      const { point, left, right, vertexByDevice, leftRows, rightRows, shared, edge } = layout;
      const fibers = cable.tubes.flatMap(tube => tube.fibers);
      const fiberIds = fibers.map(fiber => fiber.id);
      const [routeNode, markers, reservations, segments, opticalConnections, terminations, deletedFiber, deletedTube] = await Promise.all([
        tx.cableRouteNode.findFirst({ where: { cableId: id, nodeType: { not: 'CUT_MARKER' } } }),
        tx.cableRouteNode.findMany({ where: { nodeType: 'CUT_MARKER', OR: [{ cableId: id }, { nodeId: id }] } }),
        tx.fiberReservation.findMany({ where: { fiberId: { in: fiberIds }, status: 'ACTIVE' } }),
        tx.fiberSegment.findMany({ where: { fiberId: { in: fiberIds } } }),
        tx.opticalConnection.findMany({ where: { OR: [{ sourceFiberId: { in: fiberIds } }, { targetFiberId: { in: fiberIds } }, { sourceTermination: { entityType: 'FIBER', entityId: { in: fiberIds } } }, { targetTermination: { entityType: 'FIBER', entityId: { in: fiberIds } } }] }, include: { sourceTermination: true, targetTermination: true } }),
        tx.opticalTermination.findMany({ where: { entityType: 'FIBER', entityId: { in: fiberIds } } }),
        tx.fiber.findFirst({ where: { cableId: id, deletedAt: { not: null } } }),
        tx.fiberTube.findFirst({ where: { cableId: id, deletedAt: { not: null } } }),
      ]);
      if (routeNode || deletedFiber || deletedTube || cable.technicalLengthMeters !== null) {
        throw new ConflictException('Este cable tiene datos históricos, nodos de ruta o longitud técnica que todavía no se pueden trasladar al dividirlo. No se modificó el cable.');
      }
      const terminalIds = [...new Set(segments.flatMap(segment => [segment.startTerminationId, segment.endTerminationId]))];
      const segmentTerminations = terminalIds.length ? await tx.opticalTermination.findMany({ where: { id: { in: terminalIds } } }) : [];
      const deviceKey = (connection: { elementType: string; elementId: string }) => `${connection.elementType === 'ODF' ? 'ODF' : 'BOX'}:${connection.elementId}`;
      const opticalPlan = planOpticalCut({ fiberIds, leftDevices: leftRows.map(deviceKey), rightDevices: rightRows.map(deviceKey), sharedDevice: shared ? deviceKey(shared) : undefined, fiberTerminations: terminations, links: opticalConnections, segments, segmentTerminations });
      const plan = await this.slackPlan(tx, id, path, point, layout);
      const cutPosition = positionOnCable(path, point);
      const markerSides = markers.map(marker => {
        if (marker.latitude === null || marker.longitude === null) throw new ConflictException('Una marca de corte anterior no tiene ubicación. No se modificó el cable.');
        const position = positionOnCable(path, { lat: Number(marker.latitude), lng: Number(marker.longitude) });
        if (Math.abs(position - cutPosition) < 1) throw new ConflictException('Ya hay un corte en este punto. Selecciona otra ubicación.');
        return { marker, right: position > cutPosition };
      });
      const allocations = new Map((dto.slackAllocations ?? []).map(allocation => [allocation.slackId, allocation]));
      if (allocations.size !== (dto.slackAllocations ?? []).length || allocations.size !== plan.filter(item => item.side === 'CUT').length) throw new BadRequestException('Indica los metros que quedan en cada tramo para todas las reservas en el punto de corte.');
      for (const [slackId, allocation] of allocations) {
        const entry = plan.find(item => item.side === 'CUT' && item.record.id === slackId);
        const decimal = /^(?:0|[1-9]\d*)(?:\.\d{1,30})?$/;
        if (!entry || typeof allocation.leftMeters !== 'string' || !decimal.test(allocation.leftMeters) || typeof allocation.expectedMeters !== 'string' || !decimal.test(allocation.expectedMeters) || new Prisma.Decimal(allocation.leftMeters).gt(entry.record.meters)) throw new BadRequestException('El reparto de metros de la reserva no es válido.');
        if (!new Prisma.Decimal(allocation.expectedMeters).equals(entry.record.meters)) throw new ConflictException('La reserva cambió después de la consulta. Vuelve a revisar su reparto antes de cortar.');
      }
      if (edge) {
        const atCut = plan.filter(item => item.side === 'CUT');
        if (!atCut.length || !atCut.some(item => {
          const leftMeters = new Prisma.Decimal(allocations.get(item.record.id)!.leftMeters);
          return edge === 'START' ? leftMeters.gt(0) : item.record.meters.minus(leftMeters).gt(0);
        })) throw new BadRequestException('Asigna metros de reserva al tramo que queda en el extremo del corte.');
      }
      for (const entry of plan.filter(item => item.record.locationType === 'POLE')) {
        const leftMeters = entry.side === 'LEFT' ? entry.record.meters : entry.side === 'RIGHT' ? new Prisma.Decimal(0) : new Prisma.Decimal(allocations.get(entry.record.id)!.leftMeters);
        const rightMeters = entry.record.meters.minus(leftMeters);
        if ((!leftMeters.isZero() && (closestPointOnPath(entry.location, left)?.distance ?? Infinity) > 2) || (!rightMeters.isZero() && (closestPointOnPath(entry.location, right)?.distance ?? Infinity) > 2)) {
          throw new BadRequestException(`La reserva del poste ${entry.location.code} debe quedar junto al trazado del tramo al que se asigna. Selecciona el poste con mayor precisión.`);
        }
      }
      let code = `${cable.code}-2`;
      for (let n = 3; await tx.cable.findUnique({ where: { code_projectId: { code, projectId: cable.projectId } } }); n++) code = `${cable.code}-${n}`;
      const created = await tx.cable.create({ data: { projectId: cable.projectId, code, name: cable.name, type: cable.type, manufacturerId: cable.manufacturerId, model: cable.model, fiberCount: cable.fiberCount, tubeCount: cable.tubeCount, fibersPerTube: cable.fibersPerTube, installationType: cable.installationType, status: cable.status, startNodeType: shared?.elementType ?? null, startNodeId: shared?.elementId ?? null, endNodeType: cable.endNodeType, endNodeId: cable.endNodeId, description: cable.description, color: cable.color } });
      for (const { marker, right: belongsRight } of markerSides) {
        if (!belongsRight) continue;
        await tx.cableRouteNode.update({ where: { id: marker.id }, data: { ...(marker.cableId === id ? { cableId: created.id } : {}), ...(marker.nodeId === id ? { nodeId: created.id } : {}) } });
      }
      await tx.cableRouteNode.create({ data: { cableId: id, nodeType: 'CUT_MARKER', nodeId: created.id, sequence: 0, latitude: point.lat, longitude: point.lng } });
      for (const entry of plan) {
        if (entry.side === 'RIGHT') await tx.cableSlack.update({ where: { id: entry.record.id }, data: { cableId: created.id } });
        if (entry.side === 'CUT') {
          const leftMeters = new Prisma.Decimal(allocations.get(entry.record.id)!.leftMeters);
          const rightMeters = entry.record.meters.minus(leftMeters);
          if (leftMeters.isZero()) await tx.cableSlack.update({ where: { id: entry.record.id }, data: { cableId: created.id } });
          else if (!rightMeters.isZero()) {
            await tx.cableSlack.update({ where: { id: entry.record.id }, data: { meters: leftMeters } });
            await tx.cableSlack.create({ data: { cableId: created.id, locationType: entry.record.locationType, locationId: entry.record.locationId, meters: rightMeters, notes: entry.record.notes } });
          }
        }
      }
      const newFiberByOldId = new Map<string, string>();
      for (const tube of cable.tubes) {
        const copy = await tx.fiberTube.create({ data: { cableId: created.id, number: tube.number, color: tube.color, label: tube.label, fiberCapacity: tube.fiberCapacity, status: tube.status } });
        for (const fiber of tube.fibers) {
          const newFiber = await tx.fiber.create({ data: { cableId: created.id, tubeId: copy.id, number: fiber.number, numberInTube: fiber.numberInTube, color: fiber.color, label: fiber.label, status: fiber.status, attenuationDbPerKm: fiber.attenuationDbPerKm, description: fiber.description } });
          newFiberByOldId.set(fiber.id, newFiber.id);
        }
      }
      for (const reservation of reservations) await tx.fiberReservation.create({ data: { fiberId: newFiberByOldId.get(reservation.fiberId)!, projectId: reservation.projectId, reason: reservation.reason, reservedFor: reservation.reservedFor, startsAt: reservation.startsAt, expiresAt: reservation.expiresAt, status: reservation.status, createdBy: reservation.createdBy, createdAt: reservation.createdAt } });
      for (const termination of opticalPlan.terminations) await tx.opticalTermination.update({ where: { id: termination.id }, data: { entityId: newFiberByOldId.get(termination.fiberId)! } });
      for (const link of opticalPlan.links) await tx.opticalConnection.update({ where: { id: link.id }, data: { ...(link.sourceFiberId ? { sourceFiberId: newFiberByOldId.get(link.sourceFiberId)! } : {}), ...(link.targetFiberId ? { targetFiberId: newFiberByOldId.get(link.targetFiberId)! } : {}), version: { increment: 1 } } });
      for (const segment of opticalPlan.segments) await tx.fiberSegment.update({ where: { id: segment.id }, data: { fiberId: newFiberByOldId.get(segment.fiberId)! } });
      for (const [index, connection] of leftRows.entries()) await tx.cableConnection.update({ where: { id: connection.id }, data: { sequence: index, role: vertexByDevice.get(`${connection.elementType}:${connection.elementId}`) === 0 ? 'START' : 'PASS' } });
      if (shared) {
        await tx.cableConnection.update({ where: { id: shared.id }, data: { sequence: leftRows.length, role: 'END' } });
        await tx.cableConnection.create({ data: { cableId: created.id, elementType: shared.elementType, elementId: shared.elementId, sequence: 0, role: 'START', connectionType: shared.connectionType, fiberFrom: shared.fiberFrom, fiberTo: shared.fiberTo, lossDb: shared.lossDb, notes: shared.notes } });
      }
      for (const [index, connection] of rightRows.entries()) await tx.cableConnection.update({ where: { id: connection.id }, data: { cableId: created.id, sequence: index + (shared ? 1 : 0), role: vertexByDevice.get(`${connection.elementType}:${connection.elementId}`) === path.length - 1 ? 'END' : 'PASS' } });
      await tx.cable.update({ where: { id }, data: { endNodeType: shared?.elementType ?? null, endNodeId: shared?.elementId ?? null, version: { increment: 1 } } });
      for (const [cableId, points] of [[id, left], [created.id, right]] as const) {
        const wkt = `LINESTRING(${points.map(p => `${p.lng} ${p.lat}`).join(',')})`;
        await tx.$executeRaw`UPDATE cables SET geometry = ST_SetSRID(ST_GeomFromText(${wkt}), 4326), "calculatedLengthMeters" = ST_Length(ST_SetSRID(ST_GeomFromText(${wkt}), 4326)::geography) WHERE id = ${cableId}`;
      }
      return { originalCableId: id, newCableId: created.id, newCableCode: code, latitude: point.lat, longitude: point.lng };
    }, { timeout: 30_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
