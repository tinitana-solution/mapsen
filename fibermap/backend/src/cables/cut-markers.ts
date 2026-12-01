import { distanceMeters } from './cable-geometry.js';
import { BadRequestException } from '@nestjs/common';

export interface CutMarkerData { id: string; cableId: string; nodeId: string; latitude: unknown; longitude: unknown; inferred?: boolean }
export interface CutMarkerCable { id: string; code: string; fiberCount: number }
export interface CutMarkerConnection { cableId: string; elementId: string }
export interface CutMarkerBox { id: string; latitude: unknown; longitude: unknown }
export interface CutMarkerFiber { id: string; cableId: string }
export interface CutMarkerLink { boxId: string; sourceFiberId: string; targetFiberId: string }

export function assertCutMarkerEndpoints(cableId: string, path: Array<{ lat: number; lng: number }>, markers: CutMarkerData[]) {
  for (const marker of markers) {
    if (marker.latitude === null || marker.longitude === null) throw new BadRequestException('Una marca de corte no tiene ubicación.');
    const point = { lat: Number(marker.latitude), lng: Number(marker.longitude) };
    const endpoint = marker.cableId === cableId ? path[path.length - 1] : marker.nodeId === cableId ? path[0] : undefined;
    if (!endpoint || !Number.isFinite(point.lat) || !Number.isFinite(point.lng) || distanceMeters(endpoint, point) > 0.5) throw new BadRequestException('El extremo del cable debe permanecer en el punto de corte.');
  }
}

// Una manga cuenta solo si ambos tramos llegan a ella y la unión directa cubre todos sus hilos.
export function pendingCutMarkers(markers: CutMarkerData[], cables: CutMarkerCable[], connections: CutMarkerConnection[], boxes: CutMarkerBox[], fibers: CutMarkerFiber[], links: CutMarkerLink[]) {
  const cableById = new Map(cables.map(cable => [cable.id, cable]));
  return markers.flatMap(marker => {
    const left = cableById.get(marker.cableId), right = cableById.get(marker.nodeId);
    const lat = Number(marker.latitude), lng = Number(marker.longitude);
    if (!left || !right || marker.latitude === null || marker.longitude === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const boxIdsFor = (id: string) => new Set(connections.filter(connection => connection.cableId === id).map(connection => connection.elementId));
    const leftBoxes = boxIdsFor(left.id), rightBoxes = boxIdsFor(right.id);
    const leftFibers = fibers.filter(fiber => fiber.cableId === left.id), rightFibers = fibers.filter(fiber => fiber.cableId === right.id);
    const leftIds = new Set(leftFibers.map(fiber => fiber.id)), rightIds = new Set(rightFibers.map(fiber => fiber.id));
    const eligibleBoxes = boxes.filter(box => leftBoxes.has(box.id) && rightBoxes.has(box.id) && distanceMeters({ lat, lng }, { lat: Number(box.latitude), lng: Number(box.longitude) }) <= 2);
    const repaired = leftFibers.length === left.fiberCount && rightFibers.length === right.fiberCount && leftFibers.length > 0 && eligibleBoxes.some(box => {
      const joinedLeft = new Set<string>(), joinedRight = new Set<string>();
      for (const link of links.filter(item => item.boxId === box.id)) {
        if (leftIds.has(link.sourceFiberId) && rightIds.has(link.targetFiberId)) { joinedLeft.add(link.sourceFiberId); joinedRight.add(link.targetFiberId); }
        if (rightIds.has(link.sourceFiberId) && leftIds.has(link.targetFiberId)) { joinedRight.add(link.sourceFiberId); joinedLeft.add(link.targetFiberId); }
      }
      return leftFibers.every(fiber => joinedLeft.has(fiber.id)) && rightFibers.every(fiber => joinedRight.has(fiber.id));
    });
    return repaired ? [] : [{ id: marker.id, cableId: left.id, cableCode: left.code, otherCableId: right.id, otherCableCode: right.code, latitude: lat, longitude: lng, existingMangaId: eligibleBoxes[0]?.id ?? null, inferred: marker.inferred ?? false }];
  });
}
