import { BadRequestException, ForbiddenException, RequestMethod, ValidationPipe, type Type } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { describe, expect, it } from 'vitest';
import { AuthController } from '../auth/auth.controller.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { BoxesController } from '../boxes/boxes.controller.js';
import { FibersController } from '../fibers/fibers.controller.js';
import { UsersController } from '../users/users.controller.js';
import { CreateEditRequestDto, EditRequestsController, ReviewEditRequestDto } from './edit-requests.controller.js';

// Leer la política de los decoradores reales evita duplicarla en el doble HTTP.
function accessTo<T extends Type>(controller: T, name: keyof InstanceType<T>) {
  const handler = controller.prototype[name];
  const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)];
  return (role?: string) => {
    const user = role ? { id: 'u', roles: [role] } : undefined;
    const context = new ExecutionContextHost([{ method, user }], controller, handler);
    return new RolesGuard(new Reflector(), { editRequest: { findFirst: async () => null } } as never).canActivate(context);
  };
}

describe('RolesGuard y acceso a la edición', () => {
  it.each([
    ['POST', accessTo(BoxesController, 'create')],
    ['PUT', accessTo(FibersController, 'setTerminations')],
    ['PATCH', accessTo(BoxesController, 'update')],
    ['DELETE', accessTo(BoxesController, 'remove')],
  ] as const)('exige permisos de edición para %s sin política explícita', async (_, allowed) => {
    await expect(allowed('VIEWER')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(allowed('OPERATOR')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(allowed('ADMIN')).resolves.toBe(true);
  });

  it('conserva la lectura de la red y respeta las consultas reservadas a administradores', async () => {
    const listBoxes = accessTo(BoxesController, 'findAll');
    const listUsers = accessTo(UsersController, 'findAll');
    await expect(listBoxes('VIEWER')).resolves.toBe(true);
    await expect(listUsers('OPERATOR')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(listUsers('ADMIN')).resolves.toBe(true);
  });

  it('permite pedir acceso y reserva la revisión para administradores', async () => {
    const list = accessTo(EditRequestsController, 'list');
    const create = accessTo(EditRequestsController, 'create');
    const review = accessTo(EditRequestsController, 'review');
    await expect(list('VIEWER')).resolves.toBe(true);
    await expect(create('VIEWER')).resolves.toBe(true);
    await expect(create('OPERATOR')).resolves.toBe(true);
    await expect(review('VIEWER')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(review('OPERATOR')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(review('ADMIN')).resolves.toBe(true);
  });

  it('mantiene el registro, ingreso y renovación de sesión públicos y las preferencias personales editables', async () => {
    for (const route of ['register', 'login', 'refresh'] as const) {
      const publicAction = accessTo(AuthController, route);
      await expect(publicAction()).resolves.toBe(true);
    }
    const updatePreferences = accessTo(AuthController, 'updatePreferences');
    for (const role of ['VIEWER', 'OPERATOR', 'ADMIN']) {
      await expect(updatePreferences(role)).resolves.toBe(true);
    }
    await expect(updatePreferences()).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('Validación de las peticiones de edición', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });
  const parse = (metatype: Type, body: unknown) => pipe.transform(body, { type: 'body', metatype });

  it('recorta espacios, acepta 500 caracteres y descarta campos ajenos al formulario', async () => {
    const reason = 'a'.repeat(500);
    await expect(parse(CreateEditRequestDto, { reason: ` ${reason} `, status: 'APPROVED', requesterId: 'otro' }))
      .resolves.toEqual({ reason });
    await expect(parse(ReviewEditRequestDto, { status: 'REJECTED', response: '  Incompleta  ', reviewerId: 'otro' }))
      .resolves.toEqual({ status: 'REJECTED', response: 'Incompleta' });
  });

  it.each(['   ', 10, 'a'.repeat(501)])('rechaza motivos vacíos, no textuales o largos (caso %#)', async reason => {
    await expect(parse(CreateEditRequestDto, { reason })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza decisiones no definitivas o respuestas demasiado largas', async () => {
    await expect(parse(ReviewEditRequestDto, { status: 'PENDING' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(parse(ReviewEditRequestDto, { status: 'APPROVED', response: 'a'.repeat(501) }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});
