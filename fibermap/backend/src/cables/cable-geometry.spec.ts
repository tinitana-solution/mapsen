import { describe, expect, it } from 'vitest';
import { closestPointOnPath, connectionsFromPath, distanceMeters, nearestWithin, snapPathToElements, type LocatedElement } from './cable-geometry.js';

// ~111 m por 0.001° de latitud; se usan desplazamientos pequeños para controlar metros.
const M = 1 / 110_540;
const el = (id: string, kind: LocatedElement['kind'], lat: number, lng: number): LocatedElement => ({ id, kind, code: id, name: id, lat, lng });

describe('closestPointOnPath', () => {
  it('proyecta el clic sobre el segmento más cercano', () => {
    const result = closestPointOnPath({ lat: 50 * M, lng: 3 * M }, [
      { lat: 0, lng: 0 }, { lat: 100 * M, lng: 0 }, { lat: 200 * M, lng: 0 },
    ]);
    expect(result?.segment).toBe(0);
    expect(result?.point.lat).toBeCloseTo(50 * M, 8);
    expect(result?.point.lng).toBeCloseTo(0, 8);
    expect(result?.distance).toBeGreaterThan(2);
  });

  it('limita la proyección a los extremos del cable', () => {
    const result = closestPointOnPath({ lat: 150 * M, lng: 0 }, [{ lat: 0, lng: 0 }, { lat: 100 * M, lng: 0 }]);
    expect(result?.point.lat).toBeCloseTo(100 * M, 8);
    expect(closestPointOnPath({ lat: 0, lng: 0 }, [])).toBeNull();
  });
});

describe('snapPathToElements', () => {
  const odf = el('ODF-1', 'ODF', 0, 0);
  const nap = el('NAP-1', 'NAP', 100 * M, 0);

  it('mueve un vértice cercano al centro exacto del dispositivo', () => {
    const path = snapPathToElements([{ lat: 3 * M, lng: 0 }, { lat: 100 * M + 2 * M, lng: 0 }], [odf, nap], 10);
    expect(path[0]).toMatchObject({ lat: 0, lng: 0, element: odf });
    expect(path[1]).toMatchObject({ lat: nap.lat, lng: nap.lng, element: nap });
  });

  it('NO conecta un dispositivo que solo queda cerca de la línea entre dos puntos (nadie hizo clic ahí)', () => {
    // MAN-1 está a solo 4 m de la línea recta entre los dos puntos, pero ninguno de los dos puntos
    // es un clic sobre ella: el trazado solo conecta lo que el usuario marcó, no lo que la línea
    // simplemente "pasa cerca".
    const mid = el('MAN-1', 'MANGA', 50 * M, 4 * M);
    const path = snapPathToElements([{ lat: 0, lng: 0 }, { lat: 100 * M, lng: 0 }], [odf, mid, nap], 10);
    expect(path.map((p) => p.element?.id ?? '-')).toEqual(['ODF-1', 'NAP-1']);
  });

  it('conecta un dispositivo solo si hay un vértice (un punto del trazado) cerca de él', () => {
    const a = el('A', 'MANGA', 70 * M, 0);
    const b = el('B', 'MANGA', 30 * M, 0);
    // Un vértice explícito en (30·M, 0) sí cuenta como "clic sobre B"; A no tiene ningún vértice
    // cerca (solo queda cerca de la línea), así que no se conecta.
    const path = snapPathToElements([{ lat: 0, lng: 0 }, { lat: 30 * M, lng: 0 }, { lat: 100 * M, lng: 0 }], [a, b], 10);
    expect(path.map((p) => p.element?.id ?? '-')).toEqual(['-', 'B', '-']);
  });

  it('ignora dispositivos lejos de todos los vértices', () => {
    const far = el('FAR', 'NAP', 50 * M, 60 * M);
    const path = snapPathToElements([{ lat: 0, lng: 0 }, { lat: 100 * M, lng: 0 }], [far], 10);
    expect(path).toHaveLength(2);
    expect(path.every((p) => !p.element)).toBe(true);
  });
});

describe('connectionsFromPath', () => {
  it('asigna START, PASS y END y no repite dispositivos', () => {
    const a = el('A', 'ODF', 0, 0);
    const b = el('B', 'MANGA', 0.001, 0);
    const c = el('C', 'NAP', 0.002, 0);
    const path = [
      { lat: a.lat, lng: a.lng, element: a },
      { lat: b.lat, lng: b.lng, element: b },
      { lat: 0.0015, lng: 0 },
      { lat: c.lat, lng: c.lng, element: c },
    ];
    expect(connectionsFromPath(path).map((c) => [c.element.id, c.role, c.sequence])).toEqual([
      ['A', 'START', 0],
      ['B', 'PASS', 1],
      ['C', 'END', 2],
    ]);
  });

  it('un trazado que termina en un punto libre no tiene END', () => {
    const a = el('A', 'ODF', 0, 0);
    const path = [{ lat: 0, lng: 0, element: a }, { lat: 0.001, lng: 0 }];
    expect(connectionsFromPath(path).map((c) => c.role)).toEqual(['START']);
  });
});

describe('distanceMeters', () => {
  it('mide metros en un eje', () => {
    expect(distanceMeters({ lat: 0, lng: 0 }, { lat: 100 * M, lng: 0 })).toBeCloseTo(100, 0);
  });
});

describe('nearestWithin', () => {
  const poles = [{ lat: 0, lng: 0, id: 'a' }, { lat: 3 * M, lng: 0, id: 'b' }, { lat: 50 * M, lng: 0, id: 'c' }];

  it('devuelve el candidato más cercano dentro del radio', () => {
    expect(nearestWithin({ lat: 2 * M, lng: 0 }, poles, 5)?.id).toBe('b');
  });

  it('devuelve null si nada está dentro del radio', () => {
    expect(nearestWithin({ lat: 20 * M, lng: 0 }, poles, 5)).toBeNull();
    expect(nearestWithin({ lat: 0, lng: 0 }, [], 5)).toBeNull();
  });
});
describe('trazado con puntos insuficientes', () => {
  it('devuelve una lista vacía cuando no hay puntos', () => {
    const resultado = snapPathToElements([], [], 10);

    expect(resultado).toEqual([]);
  });

  it('conserva un único punto sin conectarlo a dispositivos', () => {
    const odf = el('ODF-1', 'ODF', 0, 0);
    const resultado = snapPathToElements(
      [{ lat: 0, lng: 0 }],
      [odf],
      10
    );

    expect(resultado).toEqual([{ lat: 0, lng: 0 }]);
  });
});
describe('actualización del trazado de fibra', () => {
  it('identifica el nuevo destino al modificar el recorrido', () => {
    const odf = el('ODF-1', 'ODF', 0, 0);
    const mangaA = el('MANGA-A', 'MANGA', 50 * M, 0);
    const mangaB = el('MANGA-B', 'MANGA', 100 * M, 0);

    const recorridoOriginal = snapPathToElements(
      [
        { lat: odf.lat, lng: odf.lng },
        { lat: mangaA.lat, lng: mangaA.lng },
      ],
      [odf, mangaA, mangaB],
      10,
    );

    const recorridoModificado = snapPathToElements(
      [
        { lat: odf.lat, lng: odf.lng },
        { lat: mangaB.lat, lng: mangaB.lng },
      ],
      [odf, mangaA, mangaB],
      10,
    );

    expect(
      connectionsFromPath(recorridoOriginal).map((c) => c.element.id),
    ).toEqual(['ODF-1', 'MANGA-A']);

    expect(
      connectionsFromPath(recorridoModificado).map((c) => c.element.id),
    ).toEqual(['ODF-1', 'MANGA-B']);
  });
});