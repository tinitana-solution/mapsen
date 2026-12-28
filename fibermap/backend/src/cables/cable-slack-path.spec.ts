import { describe, expect, it, vi } from 'vitest';
import { CablesService } from './cables.service.js';

function setup() {
  const db = {
    cableSlack: { findMany: vi.fn().mockResolvedValue([{ locationType: 'POLE', locationId: 'p' }]) },
    pole: { findMany: vi.fn().mockResolvedValue([{ id: 'p', code: 'POSTE-1', latitude: 0, longitude: 0.001 }]) },
  };
  const service = new CablesService(db as never, {} as never, {} as never) as unknown as { assertSlacksOnPath(id: string, path: unknown[], connections: unknown[]): Promise<void> };
  return { db, service };
}

describe('protección de reservas al modificar un trazado', () => {
  it('permite la edición si la fibra sigue pasando por el poste', async () => {
    const { service } = setup();
    await expect(service.assertSlacksOnPath('c', [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.002 }], [])).resolves.toBeUndefined();
  });
  it('rechaza alejar la fibra de un poste con reserva', async () => {
    const { service } = setup();
    await expect(service.assertSlacksOnPath('c', [{ lat: .001, lng: 0 }, { lat: .001, lng: .002 }], [])).rejects.toThrow('POSTE-1');
  });
  it('rechaza quitar una caja que tiene una reserva', async () => {
    const { service, db } = setup();
    db.cableSlack.findMany.mockResolvedValue([{ locationType: 'BOX', locationId: 'b' }]);
    await expect(service.assertSlacksOnPath('c', [{ lat: 0, lng: 0 }, { lat: 0, lng: .002 }], [])).rejects.toThrow('dispositivos con reservas');
  });
});
