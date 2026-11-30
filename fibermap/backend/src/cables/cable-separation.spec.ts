import { describe, expect, it } from 'vitest';
import { separateCableSegments } from '../../../frontend/src/lib/cableSeparation.js';

describe('separación visual de cables', () => {
  const a = { lat: 0, lng: 0 };
  const b = { lat: 0, lng: 1 };
  const c = { lat: 1, lng: 1 };
  it('separa tramos coincidentes incluso en dirección inversa, sin mover los puntos', () => {
    const routes = [{ id: 'a', path: [a, b, c] }, { id: 'b', path: [b, a] }];
    const result = separateCableSegments(routes);
    const first = result.get('a')!.features;
    const second = result.get('b')!.features;
    expect(first[0].properties.offset).toBe(-4.5);
    expect(second[0].properties.offset).toBe(-4.5); // misma dirección visual al invertir el trayecto
    expect(first[1].properties.offset).toBe(0);
    expect(first[0].geometry.coordinates).toEqual([[0, 0], [1, 0]]);
    expect(routes[0].path).toEqual([a, b, c]);
  });
});
