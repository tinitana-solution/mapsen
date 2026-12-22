import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { describe, expect, it, vi } from 'vitest';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CustomersController } from '../customers/customers.controller.js';
import { EditRequestsController } from './edit-requests.controller.js';
import { EditRequestsService } from './edit-requests.service.js';

function setup() {
  const active = { id: 'r', requesterId: 't', status: 'APPROVED', scopes: ['customers.update'], expiresAt: new Date(Date.now() + 60000), revokedAt: null };
  const db = {
    user: { findUnique: vi.fn().mockResolvedValue({ status: 'ACTIVE', roles: [{ name: 'ADMIN' }] }) },
    editRequest: { findUnique: vi.fn().mockResolvedValue(active), updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn().mockResolvedValue({ ...active, revokedAt: new Date(), revokedById: 'admin' }) },
  };
  return { db, service: new EditRequestsService({ ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) } as never) };
}

describe('revocación de permiso', () => {
  it('registra quién revocó y cuándo, conservando la aprobación y su alcance', async () => {
    const { db, service } = setup();
    const result = await service.revoke('admin', 'r');
    expect(result.revokedById).toBe('admin');
    expect(db.editRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'r', status: 'APPROVED', revokedAt: null, expiresAt: { gt: expect.any(Date) } }),
      data: { revokedAt: expect.any(Date), revokedById: 'admin' },
    }));
  });
  it('rechaza solicitudes no vigentes y la carrera entre dos administradores', async () => {
    const { db, service } = setup();
    db.editRequest.findUnique.mockResolvedValueOnce({ status: 'APPROVED', revokedAt: new Date(), scopes: ['customers.update'], expiresAt: new Date(Date.now() + 60000) } as never);
    await expect(service.revoke('admin', 'r')).rejects.toBeInstanceOf(ConflictException);
    db.editRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.revoke('admin', 'r')).rejects.toBeInstanceOf(ConflictException);
  });
  it('impide que un técnico revoque permisos', async () => {
    const { db, service } = setup();
    db.user.findUnique.mockResolvedValue({ status: 'ACTIVE', roles: [{ name: 'OPERATOR' }] });
    await expect(service.revoke('t', 'r')).rejects.toBeInstanceOf(ForbiddenException);
    const guard = new RolesGuard(new Reflector(), {} as never);
    const ctx = new ExecutionContextHost([{ method: 'POST', user: { id: 't', roles: ['OPERATOR'] } }], EditRequestsController, EditRequestsController.prototype.revoke);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('excluye permisos revocados al comprobar una escritura', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const guard = new RolesGuard(new Reflector(), { editRequest: { findFirst } } as never);
    const ctx = new ExecutionContextHost([{ method: 'PATCH', user: { id: 't', roles: ['OPERATOR'] } }], CustomersController, CustomersController.prototype.update);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ revokedAt: null, scopes: { has: 'customers.update' } }) }));
  });
});
