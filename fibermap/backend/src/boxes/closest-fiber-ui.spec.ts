import { describe, expect, it } from 'vitest';
import { closestFiberPoint } from '../../../frontend/src/lib/closestFiber.js';

describe('selección de fibra para una manga', () => {
  it('proyecta el clic a la fibra y calcula la distancia de otras fibras', () => {
    const path = [{ lat: 0, lng: 0 }, { lat: 0, lng: .001 }];
    const hit = closestFiberPoint({ lat: .000005, lng: .0005 }, path)!;
    expect(hit.point.lat).toBeCloseTo(0, 8);
    expect(hit.point.lng).toBeCloseTo(.0005, 8);
    expect(hit.distance).toBeLessThan(1);
    expect(closestFiberPoint(hit.point, [{ lat: .001, lng: 0 }, { lat: .001, lng: .001 }])!.distance).toBeGreaterThan(2);
  });
  it('descarta trazados sin segmentos', () => {
    expect(closestFiberPoint({ lat: 0, lng: 0 }, [])).toBeNull();
  });
});
