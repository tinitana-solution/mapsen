import { ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { describe, expect, it, vi } from 'vitest';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { BoxesController } from '../boxes/boxes.controller.js';
import { CustomersController } from '../customers/customers.controller.js';
import { ReviewEditRequestDto } from './edit-requests.controller.js';

describe('permisos temporales', () => {
  it('exige un permiso vigente específico para cada escritura', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const guard = new RolesGuard(new Reflector(), { editRequest: { findFirst } } as never);
    const context = (controller: typeof BoxesController | typeof CustomersController, method: string, name: 'create' | 'update' | 'remove') =>
      new ExecutionContextHost([{ method, user: { id: 'tecnico', roles: ['OPERATOR'] } }], controller, controller.prototype[name]);
    await expect(guard.canActivate(context(BoxesController, 'POST', 'create'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ requesterId: 'tecnico', status: 'APPROVED', scopes: { has: 'network.create' }, expiresAt: { gt: expect.any(Date) } }) }));
    findFirst.mockResolvedValue({ id: 'permiso' });
    expect(await guard.canActivate(context(CustomersController, 'PATCH', 'update'))).toBe(true);
    expect(findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ scopes: { has: 'customers.update' } }) }));
  });

  it('valida alcance y duración al aprobar', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    const parse = (body: object) => pipe.transform(body, { type: 'body', metatype: ReviewEditRequestDto });
    await expect(parse({ status: 'APPROVED' })).rejects.toThrow();
    await expect(parse({ status: 'APPROVED', scopes: ['users.update'], durationMinutes: 60 })).rejects.toThrow();
    await expect(parse({ status: 'APPROVED', scopes: ['network.update'], durationMinutes: 0 })).rejects.toThrow();
    await expect(parse({ status: 'APPROVED', scopes: ['network.update'], durationMinutes: 60 })).resolves.toMatchObject({ scopes: ['network.update'], durationMinutes: 60 });
    await expect(parse({ status: 'REJECTED' })).resolves.toMatchObject({ status: 'REJECTED' });
  });
});
