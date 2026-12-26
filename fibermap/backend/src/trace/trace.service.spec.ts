import { describe, expect, it } from 'vitest';
import { TraceService } from './trace.service.js';
import type { DeviceTerminal, FiberContinuityMapping } from '../cables/connections-table.service.js';

// Red de prueba: ODF-1 —F-1→ M-1 (el hilo 1 de F-1 se fusiona con el hilo 1 de F-5 en el puerto 3)
// —F-5→ NAP-A (el hilo pasa de largo, no entra a ningún puerto) —F-5→ NAP-B (entra al splitter).
const fibers: Record<string, { cableId: string; code: string; number: number }> = {
  'f1-1': { cableId: 'F-1', code: 'F-1', number: 1 },
  'f1-2': { cableId: 'F-1', code: 'F-1', number: 2 },
  'f5-1': { cableId: 'F-5', code: 'F-5', number: 1 },
};
const stops: Record<string, Array<{ elementType: string; elementId: string; sequence: number; fiberFrom: number; fiberTo: number }>> = {
  'F-1': [
    { elementType: 'ODF', elementId: 'odf', sequence: 0, fiberFrom: 1, fiberTo: 12 },
    { elementType: 'MANGA', elementId: 'manga', sequence: 1, fiberFrom: 1, fiberTo: 12 },
  ],
  'F-5': [
    { elementType: 'MANGA', elementId: 'manga', sequence: 0, fiberFrom: 1, fiberTo: 12 },
    { elementType: 'NAP', elementId: 'napA', sequence: 1, fiberFrom: 1, fiberTo: 12 },
    { elementType: 'NAP', elementId: 'napB', sequence: 2, fiberFrom: 1, fiberTo: 12 },
  ],
};
const fiberOn = (id: string) => ({ fiberId: id, cableId: fibers[id].cableId, cableCode: fibers[id].code, number: fibers[id].number, color: 'AZUL' });
const terminal = (key: string, label: string, fiberIds: string[], group = 'Puertos'): DeviceTerminal =>
  ({ key, group, label, status: 'USED', fibers: fiberIds.map(fiberOn), peers: [], connectionIds: [], remote: [] });
const sheets: Record<string, DeviceTerminal[]> = {
  odf: [terminal('ODF_PORT:1', 'Puerto 1', ['f1-1']), terminal('ODF_PORT:2', 'Puerto 2', ['f1-2'])],
  manga: [terminal('BOX_PORT:p3', 'Puerto 3', ['f1-1', 'f5-1'])],
  napA: [],
  napB: [terminal('SPLITTER_OUTPUT:s1', 'SPL · Puerto 1', ['f5-1'], 'Splitter SPL (1:8)')],
};
const devices: Record<string, { code: string; type?: string }> = { odf: { code: 'ODF-1' }, manga: { code: 'M-1', type: 'MANGA' }, napA: { code: 'NAP-A', type: 'NAP' }, napB: { code: 'NAP-B', type: 'NAP' } };
const mappings: Record<string, FiberContinuityMapping[]> = {};

const prisma = {
  odf: { findUnique: async ({ where }: any) => (devices[where.id] ? { code: devices[where.id].code, name: null, capacity: 12, deletedAt: null } : null) },
  box: { findUnique: async ({ where }: any) => (devices[where.id]?.type ? { code: devices[where.id].code, name: null, type: devices[where.id].type, deletedAt: null } : null) },
  cableConnection: { findMany: async ({ where }: any) => stops[where.cableId] ?? [] },
  fiber: {
    findUnique: async ({ where }: any) => {
      const f = fibers[where.id];
      return f ? { id: where.id, number: f.number, color: 'AZUL', deletedAt: null, cable: { cableId: f.cableId, cable: { code: f.code } } } : null;
    },
  },
};
const table = {
  build: async (_kind: string, id: string) => ({
    portsInUse: 0,
    terminals: sheets[id],
    fiberMappings: mappings[id] ?? [],
    cables: Object.entries(stops).flatMap(([cableId, connections]) => {
      const connection = connections.find((stop) => stop.elementId === id);
      if (!connection) return [];
      const rows = Object.entries(fibers).flatMap(([fiberId, fiber]) => (
        fiber.cableId === cableId && fiber.number >= connection.fiberFrom && fiber.number <= connection.fiberTo
          ? [{ id: fiberId, number: fiber.number, color: 'AZUL', status: 'USED', service: null }]
          : []
      ));
      const index = connections.indexOf(connection);
      const role = index === 0 ? 'START' : index === connections.length - 1 ? 'END' : 'PASS';
      return [{ cableId, code: cableId, role, buffers: [{ fibers: rows }] }];
    }),
  }),
};

describe('TraceService', () => {
  const service = new TraceService(prisma as any, table as any);

  it('sigue el hilo por la fibra, las fusiones de la manga y las NAP de paso hasta el splitter', async () => {
    const result = await service.traceDevice('odf', 'odf');
    const hilo1 = result.fibers.find((f) => f.fiberId === 'f1-1')!;
    expect(hilo1.steps.map((s) => [s.deviceId, s.how, s.cableCode, s.fiberNumber, s.portLabel])).toEqual([
      ['odf', 'origin', 'F-1', 1, 'Puerto 1'],
      ['manga', 'cable', 'F-1', 1, 'Puerto 3'],
      ['manga', 'splice', 'F-5', 1, 'Puerto 3'],
      ['napA', 'cable', 'F-5', 1, null],
      ['napB', 'cable', 'F-5', 1, 'SPL · Puerto 1'],
    ]);
  });

  it('un hilo sin fusión en la manga termina ahí', async () => {
    const result = await service.traceDevice('odf', 'odf');
    const hilo2 = result.fibers.find((f) => f.fiberId === 'f1-2')!;
    expect(hilo2.steps.map((s) => s.deviceId)).toEqual(['odf', 'manga']);
  });

  it('solo devuelve el hilo solicitado y rechaza hilos fuera del dispositivo', async () => {
    const result = await service.traceDevice('odf', 'odf', 'f1-2');
    expect(result.fibers.map((fiber) => fiber.fiberId)).toEqual(['f1-2']);
    await expect(service.traceDevice('odf', 'odf', 'f5-1')).rejects.toThrow('no pertenece');
  });

  it('sigue un empalme directo entre dos cables hasta una NAP', async () => {
    const originalManga = sheets.manga;
    try {
      sheets.manga = [];
      mappings.manga = [{ id: 'direct', inputFiberId: 'f1-1', outputFiberId: 'f5-1' }];
      const { fibers: [fiber] } = await service.traceDevice('odf', 'odf', 'f1-1');
      expect(fiber.steps.map((step) => [step.deviceId, step.how, step.cableCode])).toEqual([
        ['odf', 'origin', 'F-1'], ['manga', 'cable', 'F-1'], ['manga', 'splice', 'F-5'],
        ['napA', 'cable', 'F-5'], ['napB', 'cable', 'F-5'],
      ]);
    } finally {
      sheets.manga = originalManga;
      delete mappings.manga;
    }
  });

  it('deriva hacia dos salidas de un mismo splitter, sin conectar salidas de otro splitter', async () => {
    const originalManga = sheets.manga;
    try {
      sheets.manga = [
        terminal('SPLITTER_INPUT:in', 'Entrada 1', ['f1-1'], 'SPL-1'),
        terminal('SPLITTER_OUTPUT:a', 'Salida 1', ['f5-1'], 'SPL-1'),
        terminal('SPLITTER_OUTPUT:b', 'Salida 2', ['f1-2'], 'SPL-1'),
        terminal('SPLITTER_OUTPUT:c', 'Salida 1', ['f1-2'], 'SPL-2'),
      ];
      const { fibers: [fiber] } = await service.traceDevice('odf', 'odf', 'f1-1');
      const branches = fiber.steps.filter((step) => step.how === 'splitter');
      expect(branches.map((step) => [step.parent, step.portLabel, step.fiberId])).toEqual([
        [1, 'Salida 1', 'f5-1'], [1, 'Salida 2', 'f1-2'],
      ]);
      expect(fiber.truncated).toBe(false);
    } finally {
      sheets.manga = originalManga;
    }
  });
});


describe('cambio de hilo en un cable que pasa por la manga', () => {
  it('sigue entrada 1 hacia salida 2 y continúa aguas abajo sin regresar al ODF por el hilo 2', async () => {
    const originalStops = stops['F-1'];
    const originalManga = sheets.manga;
    const originalNap = sheets.napB;
    try {
      stops['F-1'] = [...originalStops, { elementType: 'NAP', elementId: 'napB', sequence: 2, fiberFrom: 1, fiberTo: 12 }];
      sheets.manga = [];
      mappings.manga = [
        { id: 'a', inputFiberId: 'f1-1', outputFiberId: 'f1-2' },
        { id: 'b', inputFiberId: 'f1-2', outputFiberId: 'f1-1' },
      ];
      sheets.napB = [terminal('BOX_PORT:p2', 'Puerto 2', ['f1-2'])];
      const result = await new TraceService(prisma as any, table as any).traceDevice('odf', 'odf');
      const path = result.fibers.find((f) => f.fiberId === 'f1-1')!.steps;
      expect(path.map((step) => [step.deviceId, step.how, step.fiberNumber])).toEqual([
        ['odf', 'origin', 1], ['manga', 'cable', 1], ['manga', 'splice', 2], ['napB', 'cable', 2],
      ]);
      const reverse = await new TraceService(prisma as any, table as any).traceDevice('box', 'napB', 'f1-2');
      expect(reverse.fibers[0].steps.map((step) => [step.deviceId, step.how, step.fiberNumber])).toEqual([
        ['napB', 'origin', 2], ['manga', 'cable', 2], ['manga', 'splice', 1], ['odf', 'cable', 1],
      ]);
    } finally {
      stops['F-1'] = originalStops;
      sheets.manga = originalManga;
      sheets.napB = originalNap;
      delete mappings.manga;
    }
  });
});

describe('derivación de un hilo en una fibra de paso', () => {
  it('elige el splitter correspondiente al lado por el que llega un mismo hilo', async () => {
    const originalF1 = stops['F-1'];
    const originalF5 = stops['F-5'];
    const originalManga = sheets.manga;
    const originalNap = sheets.napB;
    try {
      stops['F-1'] = [...originalF1, { elementType: 'NAP', elementId: 'napB', sequence: 2, fiberFrom: 1, fiberTo: 12 }];
      stops['F-5'] = [...originalF5].reverse().map((stop, index) => ({ ...stop, sequence: index }));
      sheets.manga = [
        terminal('SPLITTER_INPUT:a-in', 'A entrada', ['f1-1'], 'SPL-A'),
        terminal('SPLITTER_OUTPUT:a-out', 'A salida', ['f1-2'], 'SPL-A'),
        terminal('SPLITTER_INPUT:b-in', 'B entrada', ['f5-1'], 'SPL-B'),
        terminal('SPLITTER_OUTPUT:b-out', 'B salida', ['f1-1'], 'SPL-B'),
      ];
      sheets.napB = [];
      const service = new TraceService(prisma as any, table as any);
      const forward = await service.traceDevice('odf', 'odf', 'f1-1');
      expect(forward.fibers[0].steps.filter((step) => step.how === 'splitter').map((step) => step.fiberId)).toEqual(['f1-2']);
      const reverse = await service.traceDevice('box', 'napB', 'f1-1');
      expect(reverse.fibers[0].steps.filter((step) => step.how === 'splitter').map((step) => step.fiberId)).toEqual(['f5-1']);
      const origin = await service.traceDevice('box', 'manga', 'f1-1');
      expect(origin.fibers[0].steps.filter((step) => step.how === 'splitter').map((step) => step.fiberId).sort()).toEqual(['f1-2', 'f5-1']);
    } finally {
      stops['F-1'] = originalF1;
      stops['F-5'] = originalF5;
      sheets.manga = originalManga;
      sheets.napB = originalNap;
    }
  });

  it('desde la manga conserva un empalme directo y la derivación en el lado opuesto', async () => {
    const originalStops = stops['F-1'];
    const originalManga = sheets.manga;
    try {
      stops['F-1'] = [...originalStops, { elementType: 'NAP', elementId: 'napB', sequence: 2, fiberFrom: 1, fiberTo: 12 }];
      sheets.manga = [
        terminal('SPLITTER_INPUT:in', 'Entrada', ['f1-2'], 'SPL-1'),
        terminal('SPLITTER_OUTPUT:out', 'Salida', ['f1-1'], 'SPL-1'),
      ];
      mappings.manga = [{ id: 'direct', inputFiberId: 'f1-1', outputFiberId: 'f5-1' }];
      const result = await new TraceService(prisma as any, table as any).traceDevice('box', 'manga', 'f1-1');
      const steps = result.fibers[0].steps;
      expect(steps.some((step) => step.how === 'splice' && step.fiberId === 'f5-1')).toBe(true);
      expect(steps.some((step) => step.how === 'splitter' && step.fiberId === 'f1-2')).toBe(true);
      expect(steps.some((step) => step.deviceId === 'odf' && step.fiberId === 'f1-2')).toBe(true);
    } finally {
      stops['F-1'] = originalStops;
      sheets.manga = originalManga;
      delete mappings.manga;
    }
  });

  it('sigue los lados correctos cuando la salida también pertenece al cable de paso', async () => {
    const originalStops = stops['F-1'];
    const originalManga = sheets.manga;
    const originalNap = sheets.napB;
    try {
      stops['F-1'] = [...originalStops, { elementType: 'NAP', elementId: 'napB', sequence: 2, fiberFrom: 1, fiberTo: 12 }];
      sheets.manga = [
        terminal('SPLITTER_INPUT:in', 'Entrada', ['f1-1'], 'SPL-1'),
        terminal('SPLITTER_OUTPUT:out', 'Salida', ['f1-2'], 'SPL-1'),
      ];
      sheets.napB = [];
      const service = new TraceService(prisma as any, table as any);
      const forward = await service.traceDevice('odf', 'odf', 'f1-1');
      expect(forward.fibers[0].steps.map((step) => [step.deviceId, step.fiberId])).toEqual([
        ['odf', 'f1-1'], ['manga', 'f1-1'], ['manga', 'f1-2'], ['napB', 'f1-2'],
      ]);
      const reverse = await service.traceDevice('box', 'napB', 'f1-2');
      expect(reverse.fibers[0].steps.map((step) => [step.deviceId, step.fiberId])).toEqual([
        ['napB', 'f1-2'], ['manga', 'f1-2'], ['manga', 'f1-1'], ['odf', 'f1-1'],
      ]);
    } finally {
      stops['F-1'] = originalStops;
      sheets.manga = originalManga;
      sheets.napB = originalNap;
    }
  });

  it('conecta solo el lado anterior a la entrada del splitter y deja libres los demás hilos', async () => {
    const originalStops = stops['F-1'];
    const originalManga = sheets.manga;
    const originalNap = sheets.napB;
    try {
      stops['F-1'] = [...originalStops, { elementType: 'NAP', elementId: 'napB', sequence: 2, fiberFrom: 1, fiberTo: 12 }];
      sheets.manga = [
        terminal('SPLITTER_INPUT:in', 'Entrada', ['f1-1'], 'SPL-1'),
        terminal('SPLITTER_OUTPUT:out', 'Salida', ['f5-1'], 'SPL-1'),
      ];
      sheets.napB = [];
      const service = new TraceService(prisma as any, table as any);
      const forward = await service.traceDevice('odf', 'odf', 'f1-1');
      expect(forward.fibers[0].steps.some((step) => step.how === 'splitter' && step.fiberId === 'f5-1')).toBe(true);
      expect(forward.fibers[0].steps.some((step) => step.deviceId === 'napB' && step.fiberId === 'f1-1')).toBe(false);
      const backward = await service.traceDevice('box', 'napB', 'f1-1');
      expect(backward.fibers[0].steps.map((step) => step.deviceId)).toEqual(['napB', 'manga']);
      expect(backward.fibers[0].steps.some((step) => step.how === 'splitter')).toBe(false);
      const fromManga = await service.traceDevice('box', 'manga', 'f1-1');
      expect(fromManga.fibers[0].steps.some((step) => step.deviceId === 'napB' && step.fiberId === 'f1-1')).toBe(false);
      const untouched = await service.traceDevice('odf', 'odf', 'f1-2');
      expect(untouched.fibers[0].steps.some((step) => step.deviceId === 'napB')).toBe(true);
    } finally {
      stops['F-1'] = originalStops;
      sheets.manga = originalManga;
      sheets.napB = originalNap;
    }
  });
});
