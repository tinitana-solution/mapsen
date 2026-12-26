import { describe, expect, it, vi } from 'vitest';
import { ConnectionsTableService } from './connections-table.service.js';
function setup(fiberFrom = 1, fiberTo = 1) {
  const tubes = [1, 2].map((number) => ({ number, color: number === 1 ? 'BLUE' : 'ORANGE', fibers: Array.from({ length: 6 }, (_, i) => ({ id: `f${(number-1)*6+i+1}`, number: (number-1)*6+i+1, numberInTube: i+1, color: 'BLUE', status: 'FREE', label: null })) }));
  const prisma = { cableConnection: { findMany: vi.fn().mockResolvedValueOnce([{ fiberFrom, fiberTo, role: 'END', cable: { id: 'c1', code: 'FIBRA-4', name: null, fiberCount: 12, startNodeType: 'MANGA', tubes } }]).mockResolvedValue([]) } };
  const service = new ConnectionsTableService(prisma as never);
  vi.spyOn(service as never, 'boxTerminals').mockResolvedValue({ terminals: [], linksByFiber: new Map() } as never);
  return service;
}
describe('inventario asignado en las tablas de fibra', () => {
  it('el indicador heredado no expone hilos fuera del rango asignado', async () => {
    const table = await setup().build('NAP', 'nap', null, true);
    expect(table.cables[0].buffers.map((buffer) => buffer.fibers.map((fiber) => fiber.number))).toEqual([[1]]);
    expect(table.cables[0].fiberTo).toBe(1);
    expect(table.cables[0].hasInventory).toBe(true);
    expect(table.cables[0].buffers.flatMap((buffer) => buffer.fibers).every((fiber) => fiber.links.length === 0)).toBe(true);
  });
  it('mantiene solo los hilos asignados incluso cuando el rango cruza buffers', async () => {
    const table = await setup(2, 8).build('NAP', 'nap');
    expect(table.cables[0].buffers.map((buffer) => buffer.fibers.map((fiber) => fiber.number))).toEqual([[2,3,4,5,6],[7,8]]);
    expect(table.cables[0]).toMatchObject({ fiberFrom: 2, fiberTo: 8 });
  });
});
