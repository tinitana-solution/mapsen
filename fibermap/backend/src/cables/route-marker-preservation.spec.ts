import { describe, expect, it, vi } from 'vitest';
import { CablesService } from './cables.service.js';

describe('actualización de nodos del recorrido', () => {
  it('conserva las marcas de corte al reemplazar postes y dispositivos', async () => {
    const tx = { cableRouteNode: { deleteMany: vi.fn(), createMany: vi.fn() } };
    const prisma = { $transaction: async (run: (client: typeof tx) => Promise<void>) => run(tx) };
    const service = new CablesService(prisma as never, {} as never, {} as never);
    await (service as unknown as { syncRouteNodes(id: string, path: unknown[]): Promise<void> }).syncRouteNodes('cable', [
      { lat: 0, lng: 0, pole: { id: 'poste', code: 'P-1' } },
      { lat: 0.0001, lng: 0, element: { id: 'caja', kind: 'NAP' } },
    ]);
    expect(tx.cableRouteNode.deleteMany).toHaveBeenCalledWith({ where: { cableId: 'cable', nodeType: { not: 'CUT_MARKER' } } });
    expect(tx.cableRouteNode.createMany).toHaveBeenCalledWith({ data: expect.arrayContaining([
      expect.objectContaining({ nodeType: 'POLE', nodeId: 'poste', sequence: 0 }),
      expect.objectContaining({ nodeType: 'NAP', nodeId: 'caja', sequence: 1 }),
    ]) });
  });
});
