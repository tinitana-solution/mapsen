import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import type { AuthenticatedUser } from '../strategies/jwt.strategy.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const { method, user } = context.switchToHttp().getRequest<{ method: string; user?: AuthenticatedUser }>();
    // Las lecturas siguen disponibles. Una escritura sin política explícita
    // requiere edición, incluso en los controladores anteriores a las peticiones.
    const write = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, targets)
      ?? (write ? ['ADMIN', 'OPERATOR'] : []);
    if (!requiredRoles.length) return true;
    const hasRole = user?.roles?.some((role) => requiredRoles.includes(role));

    if (!hasRole) {
      throw new ForbiddenException(write && user?.roles.includes('VIEWER')
        ? 'Solo tienes acceso de lectura. Solicita edición en Peticiones.'
        : 'No tienes permisos para realizar esta acción');
    }
    return true;
  }
}
