import assert from 'node:assert/strict';
import test from 'node:test';
import { cableIdFromMapFeatures } from '../src/lib/cableSelection.ts';

test('prefiere la línea visible sobre la zona de selección de una fibra vecina', () => {
  assert.equal(cableIdFromMapFeatures([
    { layer: { id: 'cables-hit' }, properties: { cableId: 'vecina' } },
    { layer: { id: 'cables-line' }, properties: { cableId: 'elegida' } },
  ]), 'elegida');
});

test('selecciona por la zona ampliada cuando no se pulsa exactamente sobre la línea', () => {
  assert.equal(cableIdFromMapFeatures([{ layer: { id: 'cables-hit' }, properties: { cableId: 'a' } }]), 'a');
  assert.equal(cableIdFromMapFeatures([{ layer: { id: 'otra' }, properties: { cableId: 'a' } }]), undefined);
});
