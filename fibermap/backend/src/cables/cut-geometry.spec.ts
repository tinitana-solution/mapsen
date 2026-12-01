import { describe, expect, it } from 'vitest';
import { positionOnCable, splitCablePath } from './cut-geometry.js';

describe('ubicación de corte sobre el trazado', () => {
  const path = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.001 }, { lat: 0.001, lng: 0.001 }];
  it('proyecta un clic cercano al tramo y conserva todos los vértices', () => {
    const result = splitCablePath(path, { lat: 0.00001, lng: 0.0005 });
    expect(result.point.lat).toBeCloseTo(0, 8);
    expect(result.point.lng).toBeCloseTo(0.0005, 8);
    expect(result.left).toEqual([path[0], result.point]);
    expect(result.right).toEqual([result.point, path[1], path[2]]);
    expect(path).toHaveLength(3);
  });
  it('corta en un vértice existente sin duplicarlo', () => {
    const result = splitCablePath(path, path[1]);
    expect(result.left).toEqual([path[0], path[1]]);
    expect(result.right).toEqual([path[1], path[2]]);
  });
  it('rechaza clics lejanos, extremos y trazados sin puntos suficientes', () => {
    expect(() => splitCablePath(path, { lat: 1, lng: 1 })).toThrow();
    expect(() => splitCablePath(path, path[0])).toThrow();
    expect(() => splitCablePath(path, path[2])).toThrow();
    expect(() => splitCablePath([path[0]], path[0])).toThrow();
  });
  it('permite preparar un tramo de reserva en el extremo cuando se solicita explícitamente', () => {
    const start = splitCablePath(path, path[0], true);
    expect(start.edge).toBe('START');
    expect(start.left).toEqual([path[0], path[0]]);
    expect(start.right).toEqual(path);
    const end = splitCablePath(path, path[2], true);
    expect(end.edge).toBe('END');
    expect(end.left).toEqual(path);
    expect(end.right).toEqual([path[2], path[2]]);
  });
});

describe('ubicación de reservas en el cable', () => {
  it('ordena los puntos por distancia recorrida, incluso en un trazado con curva', () => {
    const path = [{ lat: 0, lng: 0 }, { lat: 0, lng: .001 }, { lat: .001, lng: .001 }];
    expect(positionOnCable(path, { lat: 0, lng: .0005 })).toBeLessThan(positionOnCable(path, { lat: .0005, lng: .001 }));
  });
  it('rechaza una reserva fuera de la ruta o en dos pasos superpuestos', () => {
    expect(() => positionOnCable([{ lat: 0, lng: 0 }, { lat: 0, lng: .001 }], { lat: .01, lng: .01 })).toThrow();
    expect(() => positionOnCable([{ lat: 0, lng: 0 }, { lat: 0, lng: .001 }, { lat: 0, lng: 0 }], { lat: 0, lng: .0005 })).toThrow('varios pasos');
  });
});
