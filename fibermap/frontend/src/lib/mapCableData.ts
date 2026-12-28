import { cableColor, fiberWidth, type FiberRecord } from './network';
import type { separateCableSegments } from './cableSeparation';

export { CABLE_LAYER_IDS, cableIdFromMapFeatures } from './cableSelection';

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
