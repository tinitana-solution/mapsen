import { describe, expect, it } from 'vitest';
import { assertCutMarkerEndpoints, pendingCutMarkers } from './cut-markers.js';

describe('marcas de cortes pendientes', () => {
  const marks = [{ id: 'cut', cableId: 'a', nodeId: 'b', latitude: 0, longitude: .001 }];
  const cables = [{ id: 'a', code: 'A', fiberCount: 2 }, { id: 'b', code: 'B', fiberCount: 2 }];
  const connections = [{ cableId: 'a', elementId: 'box' }, { cableId: 'b', elementId: 'box' }];
  const boxes = [{ id: 'box', latitude: 0, longitude: .001 }];
  const fibers = [{ id: 'a1', cableId: 'a' }, { id: 'a2', cableId: 'a' }, { id: 'b1', cableId: 'b' }, { id: 'b2', cableId: 'b' }];
  const links = [{ boxId: 'box', sourceFiberId: 'a1', targetFiberId: 'b1' }, { boxId: 'box', sourceFiberId: 'a2', targetFiberId: 'b2' }];
  it('muestra la marca aunque la manga esté instalada si falta un empalme directo', () => {
    const result = pendingCutMarkers(marks, cables, connections, boxes, fibers, [links[0]]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'cut', existingMangaId: 'box', latitude: 0, longitude: .001 });
  });
  it('oculta la marca solo cuando todos los hilos de ambos tramos están unidos', () => {
    expect(pendingCutMarkers(marks, cables, connections, boxes, fibers, links)).toEqual([]);
    expect(pendingCutMarkers(marks, cables, connections, boxes, fibers.slice(0, 3), links)).toHaveLength(1);
  });
  it('mantiene la marca si falta manga, un tramo o la manga está lejos', () => {
    expect(pendingCutMarkers(marks, cables, connections.slice(0, 1), boxes, fibers, links)).toHaveLength(1);
    expect(pendingCutMarkers(marks, cables, connections, [], fibers, links)).toHaveLength(1);
    expect(pendingCutMarkers(marks, cables, connections, [{ ...boxes[0], latitude: .1 }], fibers, links)).toHaveLength(1);
  });
  it('vuelve a mostrar la marca cuando se quita un enlace', () => {
    expect(pendingCutMarkers(marks, cables, connections, boxes, fibers, links)).toEqual([]);
    expect(pendingCutMarkers(marks, cables, connections, boxes, fibers, links.slice(0, 1))).toHaveLength(1);
  });
  it('impide que el trazado se separe del punto de corte', () => {
    expect(() => assertCutMarkerEndpoints('a', [{ lat: 0, lng: 0 }, { lat: 0, lng: .001 }], marks)).not.toThrow();
    expect(() => assertCutMarkerEndpoints('b', [{ lat: 0, lng: .001 }, { lat: 0, lng: .002 }], marks)).not.toThrow();
    expect(() => assertCutMarkerEndpoints('a', [{ lat: 0, lng: 0 }, { lat: 0, lng: .002 }], marks)).toThrow('extremo');
  });
});
