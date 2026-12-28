import { describe, expect, it } from 'vitest';
import { baseMapStyle } from '../../../frontend/src/lib/baseMaps.js';
import { separateCableSegments } from '../../../frontend/src/lib/cableSeparation.js';
import { buildCableMapData, cableIdFromMapFeatures, CABLE_LAYER_IDS } from '../../../frontend/src/lib/mapCableData.js';
import { LatestMapRequest } from '../../../frontend/src/lib/latestMapRequest.js';

describe('mapas base raster', () => {
  it.each([
    ['openstreetmap', 'osm-tiles'],
    ['esri-satellite', 'esri-world-imagery'],
  ] as const)('%s reutiliza mosaicos a partir de su zoom máximo y tiene fondo visible', (id, sourceId) => {
    const style = baseMapStyle(id);
    expect(typeof style).toBe('object');
    if (typeof style === 'string') throw new Error('Se esperaba un estilo local');
    expect(style.sources[sourceId]).toMatchObject({ type: 'raster', maxzoom: 19 });
    expect(style.layers[0]).toMatchObject({ type: 'background' });
    const raster = style.layers.find((layer) => layer.type === 'raster');
    expect(raster).toBeDefined();
    expect(raster).not.toHaveProperty('maxzoom');
  });
});

describe('peticiones al mover el mapa', () => {
  it('descarta respuestas antiguas aunque lleguen después de la vista más reciente', async () => {
    const latest = new LatestMapRequest();
    const visible: string[] = [];
    let resolveFirst!: (value: string) => void;
    let resolveSecond!: (value: string) => void;
    const first = new Promise<string>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<string>((resolve) => { resolveSecond = resolve; });
    const load = async (response: Promise<string>) => {
      const controller = latest.start();
      const value = await response;
      if (latest.isCurrent(controller)) visible.push(value);
      return controller;
    };
    const oldRequest = load(first);
    const newRequest = load(second);
    resolveSecond('vista nueva');
    const active = await newRequest;
    resolveFirst('vista anterior');
    const cancelled = await oldRequest;
    expect(visible).toEqual(['vista nueva']);
    expect(cancelled.signal.aborted).toBe(true);
    latest.cancel();
    expect(active.signal.aborted).toBe(true);
    expect(latest.isCurrent(active)).toBe(false);
  });
});

describe('representación compartida de fibras', () => {
  const cables = [
    { id: 'a', code: 'A', name: null, fiberCount: 12, status: 'ACTIVE', calculatedLengthMeters: null, color: '#123456', path: [{ lng: 0, lat: 0 }, { lng: 1, lat: 1 }] },
    { id: 'b', code: 'B', name: null, fiberCount: 24, status: 'ACTIVE', calculatedLengthMeters: null, color: '#abcdef', path: [{ lng: 1, lat: 1 }, { lng: 0, lat: 0 }] },
  ];
  it('conserva las geometrías, colores, grosores y separación de cada fibra', () => {
    const separated = separateCableSegments(cables);
    const data = buildCableMapData(cables, separated);
    expect(data.features).toHaveLength(2);
    expect(data.features[0]).toMatchObject({ properties: { cableId: 'a', color: '#123456', width: 3, offset: -4.5 }, geometry: { coordinates: [[0, 0], [1, 1]] } });
    expect(data.features[1]).toMatchObject({ properties: { cableId: 'b', color: '#abcdef', width: 4, offset: -4.5 }, geometry: { coordinates: [[1, 1], [0, 0]] } });
  });
  it('no agrega líneas para una fibra sin trazado', () => {
    const data = buildCableMapData([{ ...cables[0], path: [] }], separateCableSegments([]));
    expect(data.features).toEqual([]);
  });
  it('prioriza la línea visible cuando se solapan las zonas de selección', () => {
    expect(cableIdFromMapFeatures([
      { layer: { id: 'postes' }, properties: { cableId: 'no' } },
      { layer: { id: 'cables-hit' }, properties: { cableId: 'b' } },
      { layer: { id: 'cables-line' }, properties: { cableId: 'a' } },
    ])).toBe('a');
    expect(cableIdFromMapFeatures([{ layer: { id: 'postes' }, properties: { cableId: 'no' } }])).toBeUndefined();
    expect(CABLE_LAYER_IDS).toEqual(['cables-line', 'cables-hit']);
  });
});
