import { describe, expect, it } from 'vitest';
import { planOpticalCut } from './cut-optical-plan.js';

const term = (id: string, odfId: string | null, entityType = 'FIBER', entityId = 'f') => ({ id, odfId, boxId: null, entityType, entityId });
const base = { fiberIds: ['f'], leftDevices: ['ODF:a'], rightDevices: ['ODF:b'], fiberTerminations: [], links: [], segments: [], segmentTerminations: [] };

describe('conexiones ópticas al dividir un cable', () => {
  it('traslada únicamente las terminaciones, enlaces y segmentos del lado nuevo', () => {
    const left = term('left', 'a'), right = term('right', 'b'), port = term('port', 'b', 'ODF_PORT', 'port1');
    const plan = planOpticalCut({ ...base, fiberTerminations: [left, right], links: [{ id: 'l', sourceFiberId: 'f', targetFiberId: 'f', sourceTermination: right, targetTermination: port }], segments: [{ id: 's', fiberId: 'f', startTerminationId: 'right', endTerminationId: 'port' }], segmentTerminations: [right, port] });
    expect(plan.terminations).toEqual([{ id: 'right', fiberId: 'f', side: 'RIGHT' }]);
    expect(plan.links).toEqual([{ id: 'l', sourceFiberId: 'f', targetFiberId: 'f' }]);
    expect(plan.segments).toEqual([{ id: 's', fiberId: 'f', side: 'RIGHT' }]);
  });
  it('no traslada el enlace del tramo original', () => {
    const left = term('left', 'a'), port = term('port', 'a', 'ODF_PORT', 'port1');
    const plan = planOpticalCut({ ...base, fiberTerminations: [left], links: [{ id: 'l', sourceFiberId: 'f', targetFiberId: 'f', sourceTermination: left, targetTermination: port }] });
    expect(plan.terminations).toEqual([]);
    expect(plan.links).toEqual([]);
  });
  it('rechaza conexiones que cruzan el corte o están en el dispositivo compartido', () => {
    const left = term('left', 'a'), right = term('right', 'b');
    expect(() => planOpticalCut({ ...base, links: [{ id: 'l', sourceFiberId: 'f', targetFiberId: 'f', sourceTermination: left, targetTermination: right }] })).toThrow('atraviesa');
    expect(() => planOpticalCut({ ...base, sharedDevice: 'ODF:a', fiberTerminations: [left] })).toThrow('punto del corte');
  });
  it('rechaza segmentos que cruzan el corte o tienen ubicaciones desconocidas', () => {
    const left = term('left', 'a'), right = term('right', 'b');
    const segment = { id: 's', fiberId: 'f', startTerminationId: 'left', endTerminationId: 'right' };
    expect(() => planOpticalCut({ ...base, segments: [segment], segmentTerminations: [left, right] })).toThrow('atraviesa');
    expect(() => planOpticalCut({ ...base, segments: [segment], segmentTerminations: [left] })).toThrow('no se encuentran');
  });
});
