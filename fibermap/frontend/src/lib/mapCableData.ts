import { cableColor, fiberWidth, type FiberRecord } from './network';
import type { separateCableSegments } from './cableSeparation';

export const CABLE_LAYER_IDS = ['cables-line', 'cables-hit'];

// Una fuente compartida reduce el trabajo de MapLibre sin cambiar los tramos ni sus offsets.
export function buildCableMapData(cables: FiberRecord[], separated: ReturnType<typeof separateCableSegments>) {
  return {
    type: 'FeatureCollection' as const,
    features: cables.flatMap((cable) => (separated.get(cable.id)?.features ?? []).map((feature) => ({
      ...feature,
      properties: { ...feature.properties, color: cableColor(cable), width: fiberWidth(cable.fiberCount) },
    }))),
  };
}

export function cableIdFromMapFeatures(features?: Array<{ layer?: { id?: string }; properties?: { cableId?: unknown } }>) {
  return features?.find((feature) => CABLE_LAYER_IDS.includes(feature.layer?.id ?? '') && typeof feature.properties?.cableId === 'string')?.properties?.cableId as string | undefined;
}
