import assert from 'node:assert/strict';
import test from 'node:test';
import { separateCableSegments } from '../src/lib/cableSeparation.ts';

const a = { lat: 0, lng: 0 }, b = { lat: 0, lng: 0.001 }, c = { lat: 0, lng: 0.002 };
const offsets = (routes: Array<{ id: string; path: typeof a[] }>, id: string) => separateCableSegments(routes).get(id)!.features.map((feature) => feature.properties.offset);

test('separa líneas coincidentes en ambos sentidos sin cambiar la ruta', () => {
  const routes = [{ id: 'a', path: [a, c] }, { id: 'b', path: [c, a] }];
  const before = JSON.stringify(routes);
  const result = separateCableSegments(routes);
  assert.deepEqual(result.get('a')!.features.map((feature) => feature.properties.offset), [-4.5]);
  assert.deepEqual(result.get('b')!.features.map((feature) => feature.properties.offset), [-4.5]);
  assert.equal(JSON.stringify(routes), before);
});

test('separa un tramo largo de otro que tiene un poste intermedio', () => {
  const routes = [{ id: 'a', path: [a, c] }, { id: 'b', path: [a, b, c] }];
  const result = separateCableSegments(routes);
  assert.deepEqual(result.get('a')!.features.map((feature) => feature.properties.offset), [-4.5, -4.5]);
  assert.deepEqual(result.get('b')!.features.map((feature) => feature.properties.offset), [4.5, 4.5]);
  assert.deepEqual(result.get('a')!.features.map((feature) => feature.geometry.coordinates), [[[0, 0], [0.001, 0]], [[0.001, 0], [0.002, 0]]]);
});

test('separa postes cercanos y paralelos hasta dos metros', () => {
  const routes = [{ id: 'a', path: [a, c] }, { id: 'b', path: [{ ...a, lat: 0.000009 }, { ...c, lat: 0.000009 }] }];
  assert.deepEqual(offsets(routes, 'a'), [-4.5]);
  assert.deepEqual(offsets(routes, 'b'), [4.5]);
});

test('no separa cruces ni líneas más alejadas', () => {
  const routes = [
    { id: 'a', path: [a, c] },
    { id: 'cross', path: [{ lat: -0.001, lng: 0.001 }, { lat: 0.001, lng: 0.001 }] },
    { id: 'far', path: [{ ...a, lat: 0.00003 }, { ...c, lat: 0.00003 }] },
  ];
  for (const route of routes) assert(offsets(routes, route.id).every((offset) => offset === 0));
});

test('separa tramos casi verticales aunque una ruta esté invertida', () => {
  const routes = [
    { id: 'a', path: [{ lat: 0, lng: 0 }, { lat: 0.001, lng: 0.0000001 }] },
    { id: 'b', path: [{ lat: 0.001, lng: -0.0000001 }, { lat: 0, lng: 0 }] },
  ];
  assert.deepEqual(offsets(routes, 'a'), [-4.5]);
  assert.deepEqual(offsets(routes, 'b'), [-4.5]);
});

test('conserva tramos cortos y no separa un cable de sí mismo', () => {
  const routes = [{ id: 'a', path: [a, { lat: 0, lng: 0.0000001 }, a] }];
  assert.deepEqual(offsets(routes, 'a'), [0, 0]);
});

test('el trazado en curso se separa y al cancelarlo la fibra vuelve a su posición', () => {
  const saved = { id: 'guardada', path: [a, c] };
  assert.deepEqual(offsets([saved], 'guardada'), [0]);
  const result = separateCableSegments([saved, { id: '__draft__', path: [a, b, c] }]);
  assert(result.get('guardada')!.features.every((feature) => feature.properties.offset !== 0));
  assert(result.get('__draft__')!.features.every((feature) => feature.properties.offset !== 0));
  assert.deepEqual(offsets([saved], 'guardada'), [0]);
});
