import { ForbiddenException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UsersService } from './users.service.js';

describe('Administración de usuarios', () => {
  it('rechaza la creación de administradores desde la API de usuarios', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    await expect(pipe.transform({ name: 'Prueba', email: 'test@example.com', password: '12345678', roleNames: ['ADMIN'] },
      { type: 'body', metatype: CreateUserDto })).rejects.toThrow();
  });

  it('impide modificar o desactivar una cuenta administradora', async () => {
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue({ id: 'admin', roles: [{ name: 'ADMIN' }] }), update: vi.fn() } };
    const users = new UsersService(prisma as never);
    await expect(users.update('admin', { status: 'INACTIVE' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(users.remove('admin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('usa el rol vigente y rechaza cuentas inactivas aunque el token sea anterior', async () => {
    const before = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'test-secret';
    try {
      const users = { findOne: vi.fn().mockResolvedValue({ id: 'u', email: 'u@example.com', status: 'ACTIVE', roles: [{ name: 'VIEWER', permissions: [{ name: 'network.read' }] }] }) };
      const strategy = new JwtStrategy(users as never);
      const payload = { sub: 'u', email: 'old@example.com', roles: ['ADMIN'], permissions: [] };
      expect(await strategy.validate(payload)).toMatchObject({ roles: ['VIEWER'], permissions: ['network.read'] });
      users.findOne.mockResolvedValue({ status: 'INACTIVE' });
      await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    } finally { process.env.JWT_SECRET = before; }
  });
});
