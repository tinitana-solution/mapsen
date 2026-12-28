import { describe, expect, it, vi } from 'vitest';
import { PolesService } from './poles.service.js';

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    pole: {
      findMany: vi.fn().mockImplementation(async ({ where }) => {
        if (where.latitude) return [{ id: 'existing', latitude: -3, longitude: -79 }];
        if (where.code?.in) return [{ code: 'P-1' }];
        if (where.OR) return [{ code: 'P-1-2' }, { code: 'P-1-3' }];
        return [];
      }),
      createMany: vi.fn().mockImplementation(async ({ data }) => ({ count: data.length })),
    },
  };
  const db = { project: { findFirst: vi.fn().mockResolvedValue({ id: 'project' }) }, $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  return { tx, db, service: new PolesService(db as never) };
}

describe('importación de postes', () => {
  it('conserva ubicaciones nuevas aunque los códigos y sufijos ya existan', async () => {
    const { tx, service } = setup();
    const result = await service.importFromKmz({ poles: [
      { code: 'P-1', latitude: -3, longitude: -79 },
      { code: 'P-1', latitude: -3.1, longitude: -79 },
      { code: 'P-1', latitude: -3.2, longitude: -79 },
    ] });
    expect(result).toEqual({ imported: 2, skipped: 1 });
    expect(tx.pole.createMany.mock.calls[0][0].data.map((item: { code: string }) => item.code)).toEqual(['P-1-4', 'P-1-5']);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.pole.findMany.mock.invocationCallOrder[0]);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });
  it('omite duplicados dentro del mismo lote', async () => {
    const { tx, service } = setup();
    const result = await service.importFromKmz({ poles: [
      { code: 'P-1', latitude: -4, longitude: -79 },
      { code: 'OTRO', latitude: -4, longitude: -79 },
    ] });
    expect(result).toEqual({ imported: 1, skipped: 1 });
    expect(tx.pole.createMany.mock.calls[0][0].data).toHaveLength(1);
  });
  it('no crea un proyecto ni una transacción para un lote vacío', async () => {
    const { db, service } = setup();
    await expect(service.importFromKmz({ poles: [] })).resolves.toEqual({ imported: 0, skipped: 0 });
    expect(db.project.findFirst).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
