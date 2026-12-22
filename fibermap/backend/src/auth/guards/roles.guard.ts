import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import type { AuthenticatedUser } from '../strategies/jwt.strategy.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector, private prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const { method, user } = context.switchToHttp().getRequest<{ method: string; user?: AuthenticatedUser }>();
    // Las lecturas siguen disponibles. Una escritura sin política explícita
    // requiere edición, incluso en los controladores anteriores a las peticiones.
    const write = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const controller = context.getClass().name;
    if (write && !user?.roles?.includes('ADMIN')
      && controller !== 'AuthController' && controller !== 'EditRequestsController') {
      // Rutas no clasificadas se rechazan hasta que se definan sus permisos.
      const network = ['BoxesController', 'OdfsController', 'CablesController', 'FibersController', 'TubesController', 'SplittersController', 'OpticalConnectionsController', 'PolesController'].includes(controller);
      const category = controller === 'CustomersController' ? 'customers' : network ? 'network' : null;
      const action = method === 'DELETE' ? 'delete' : method === 'POST' ? 'create' : 'update';
      if (!category || !user?.id) throw new ForbiddenException('Esta operación requiere un administrador.');
      // Las operaciones compuestas pueden modificar y sustituir registros existentes.
      // Se exige el conjunto completo para no convertir un permiso de creación en borrado.
      const compound = controller === 'CablesController' && ['split', 'reconnect', 'initializeFibers', 'confirmCutMarker'].includes(context.getHandler().name)
        || controller === 'OpticalConnectionsController' && method === 'POST' && context.getHandler().name !== 'create'
        || controller === 'BoxesController' && context.getHandler().name === 'generatePorts';
      const required = compound ? ['network.create', 'network.update', 'network.delete'] : [`${category}.${action}`];
      for (const scope of required) {
        const grant = await this.prisma.editRequest.findFirst({
          where: { requesterId: user.id, status: 'APPROVED', revokedAt: null, expiresAt: { gt: new Date() }, scopes: { has: scope } },
          select: { id: true },
        });
        if (!grant) throw new ForbiddenException('Necesitas una autorización de edición vigente del administrador.');
      }
      return true;
    }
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
