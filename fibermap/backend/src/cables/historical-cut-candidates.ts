import type { Prisma } from '@prisma/client';
import { distanceMeters } from './cable-geometry.js';
import type { CutMarkerData } from './cut-markers.js';

export interface HistoricalCutCandidate { leftId: string; rightId: string; latitude: number; longitude: number }

// El código anterior no registraba el corte. Estas señales solo permiten inferir candidatos,
// no demostrar que el usuario no haya creado los cables manualmente.
export async function findHistoricalCutCandidates(db: Prisma.TransactionClient): Promise<HistoricalCutCandidate[]> {
  return db.$queryRaw<HistoricalCutCandidate[]>`
    SELECT a.id AS "leftId", b.id AS "rightId",
           ST_Y(ST_EndPoint(a.geometry)) AS latitude, ST_X(ST_EndPoint(a.geometry)) AS longitude
    FROM cables a
    JOIN cables b ON a.id <> b.id AND a."projectId" = b."projectId"
      AND a.code = regexp_replace(b.code, '-[0-9]{1,6}$', '')
      AND CASE WHEN substring(b.code from char_length(a.code) + 2) ~ '^[0-9]{1,6}$'
        THEN substring(b.code from char_length(a.code) + 2)::integer >= 2 ELSE false END
      AND a."fiberCount" = b."fiberCount" AND a."tubeCount" = b."tubeCount" AND a."fibersPerTube" = b."fibersPerTube"
      AND a.type = b.type AND a.color = b.color AND a.name IS NOT DISTINCT FROM b.name
      AND a."manufacturerId" IS NOT DISTINCT FROM b."manufacturerId" AND a.model IS NOT DISTINCT FROM b.model
      AND a."installationType" IS NOT DISTINCT FROM b."installationType" AND a.description IS NOT DISTINCT FROM b.description
      AND a."endNodeType" IS NOT DISTINCT FROM b."startNodeType" AND a."endNodeId" IS NOT DISTINCT FROM b."startNodeId"
      AND b."createdAt" >= a."createdAt" AND a."updatedAt" >= b."createdAt" AND a."updatedAt" <= b."createdAt" + interval '35 seconds'
      AND b.geometry IS NOT NULL AND ST_Equals(ST_EndPoint(a.geometry), ST_StartPoint(b.geometry))
    WHERE a."deletedAt" IS NULL AND b."deletedAt" IS NULL AND a.geometry IS NOT NULL
      AND (SELECT count(*) FROM fibers af WHERE af."cableId" = a.id AND af."deletedAt" IS NULL) = a."fiberCount"
      AND (SELECT count(*) FROM fibers bf WHERE bf."cableId" = b.id AND bf."deletedAt" IS NULL) = b."fiberCount"
      AND NOT EXISTS (
        SELECT 1 FROM fibers af LEFT JOIN fibers bf ON bf."cableId" = b.id AND bf.number = af.number AND bf."deletedAt" IS NULL
        WHERE af."cableId" = a.id AND af."deletedAt" IS NULL AND (
          bf.id IS NULL OR af."numberInTube" IS DISTINCT FROM bf."numberInTube" OR af.color IS DISTINCT FROM bf.color
          OR af.label IS DISTINCT FROM bf.label OR af.status IS DISTINCT FROM bf.status
          OR af.description IS DISTINCT FROM bf.description OR af."attenuationDbPerKm" IS DISTINCT FROM bf."attenuationDbPerKm"
        )
      )
  `;
}

// No inferir si un extremo tiene varios candidatos o si ya pertenece a una marca registrada.
export function identifiableHistoricalCuts(candidates: HistoricalCutCandidate[], markers: CutMarkerData[]) {
  const leftCounts = new Map<string, number>(), rightCounts = new Map<string, number>();
  for (const item of candidates) { leftCounts.set(item.leftId, (leftCounts.get(item.leftId) ?? 0) + 1); rightCounts.set(item.rightId, (rightCounts.get(item.rightId) ?? 0) + 1); }
  return candidates.filter(item => {
    if (item.leftId === item.rightId || leftCounts.get(item.leftId) !== 1 || rightCounts.get(item.rightId) !== 1 || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) return false;
    return !markers.some(marker => {
      if (marker.latitude === null || marker.longitude === null) return false;
      const sharesEnd = marker.cableId === item.leftId || marker.nodeId === item.rightId || (marker.cableId === item.rightId && marker.nodeId === item.leftId);
      return sharesEnd && distanceMeters({ lat: item.latitude, lng: item.longitude }, { lat: Number(marker.latitude), lng: Number(marker.longitude) }) <= 0.5;
    });
  });
}
