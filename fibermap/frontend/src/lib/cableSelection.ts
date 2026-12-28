export const CABLE_LAYER_IDS = ['cables-line', 'cables-hit'];

// Los márgenes invisibles de fibras vecinas pueden solaparse: la línea visible tiene prioridad.
export function cableIdFromMapFeatures(features?: Array<{ layer?: { id?: string }; properties?: { cableId?: unknown } }>) {
  for (const layerId of CABLE_LAYER_IDS) {
    const match = features?.find((feature) => feature.layer?.id === layerId && typeof feature.properties?.cableId === 'string');
    if (match) return match.properties!.cableId as string;
  }
  return undefined;
}
