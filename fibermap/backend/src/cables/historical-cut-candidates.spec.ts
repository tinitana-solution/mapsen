import { describe, expect, it } from 'vitest';
import { identifiableHistoricalCuts } from './historical-cut-candidates.js';

describe('detección conservadora de cortes anteriores', () => {
  const candidate = { leftId: 'a', rightId: 'b', latitude: 0, longitude: .001 };
  it('acepta una coincidencia única y sin marca', () => {
    expect(identifiableHistoricalCuts([candidate], [])).toEqual([candidate]);
  });
  it('descarta extremos con más de una coincidencia', () => {
    expect(identifiableHistoricalCuts([candidate, { ...candidate, rightId: 'c' }], [])).toEqual([]);
    expect(identifiableHistoricalCuts([candidate, { ...candidate, leftId: 'c' }], [])).toEqual([]);
  });
  it('no duplica una marca ya registrada en ese extremo', () => {
    const marker = { id: 'm', cableId: 'a', nodeId: 'b', latitude: 0, longitude: .001 };
    expect(identifiableHistoricalCuts([candidate], [marker])).toEqual([]);
    expect(identifiableHistoricalCuts([candidate], [{ ...marker, cableId: 'other', nodeId: 'b' }])).toEqual([]);
  });
  it('no descarta una marca situada en el otro extremo', () => {
    const marker = { id: 'm', cableId: 'a', nodeId: 'other', latitude: 0, longitude: .002 };
    expect(identifiableHistoricalCuts([candidate], [marker])).toEqual([candidate]);
  });
});
