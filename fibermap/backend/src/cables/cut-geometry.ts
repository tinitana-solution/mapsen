import { BadRequestException } from '@nestjs/common';
import { closestPointOnPath, distanceMeters, type LatLng } from './cable-geometry.js';

// Proyecta el clic sobre la línea real, inserta el vértice y devuelve ambos tramos en orden.
export function splitCablePath(path: LatLng[], requested: LatLng, allowEndpointReserve = false) {
  if (path.length < 2 || path.some(p => !Number.isFinite(p.lat) || !Number.isFinite(p.lng))) throw new BadRequestException('El cable no tiene un trazado válido.');
  const nearest = closestPointOnPath(requested, path);
  if (!nearest || nearest.distance > 10) throw new BadRequestException('Selecciona un punto sobre el cable.');
  const point = nearest.point;
  const atStart = distanceMeters(path[0], point) < 1;
  const atEnd = distanceMeters(path[path.length - 1], point) < 1;
  if (atStart && atEnd) throw new BadRequestException('No se puede distinguir el inicio del final del cable en este punto.');
  if (atStart || atEnd) {
    if (!allowEndpointReserve) throw new BadRequestException('El corte debe estar al menos a un metro de los extremos del cable.');
    const endpoint = atStart ? path[0] : path[path.length - 1];
    const stationary = [endpoint, endpoint];
    return { point: endpoint, left: atStart ? stationary : [...path], right: atStart ? [...path] : stationary, edge: atStart ? 'START' as const : 'END' as const };
  }
  const left = path.slice(0, nearest.segment + 1);
  const right = path.slice(nearest.segment + 1);
  if (distanceMeters(left[left.length - 1], point) < 0.01) left[left.length - 1] = point; else left.push(point);
  if (distanceMeters(right[0], point) < 0.01) right[0] = point; else right.unshift(point);
  if (left.length < 2 || right.length < 2) throw new BadRequestException('El punto seleccionado no permite dividir el trazado.');
  return { point, left, right, edge: null };
}

// Posición métrica sobre la ruta. Se rechazan cruces que hacen imposible saber qué paso contiene la reserva.
export function positionOnCable(path: LatLng[], location: LatLng) {
  let traveled = 0;
  let best: { position: number; distance: number } | undefined;
  let ambiguous = false;
  for (let index = 0; index < path.length - 1; index++) {
    const candidate = closestPointOnPath(location, [path[index], path[index + 1]]);
    const length = distanceMeters(path[index], path[index + 1]);
    if (!candidate) continue;
    const position = traveled + distanceMeters(path[index], candidate.point);
    if (!best || candidate.distance < best.distance - 0.03) { best = { position, distance: candidate.distance }; ambiguous = false; }
    else if (Math.abs(candidate.distance - best.distance) <= 0.03 && Math.abs(position - best.position) > 1) ambiguous = true;
    traveled += length;
  }
  if (!best || best.distance > 5) throw new BadRequestException('No se pudo ubicar una reserva sobre el trazado del cable.');
  if (ambiguous) throw new BadRequestException('Una reserva coincide con varios pasos del trazado; revisa su ubicación antes de cortar.');
  return best.position;
}
