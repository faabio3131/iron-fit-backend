import { BadRequestException, NotFoundException } from '@nestjs/common';

export function resolveTenantOperationGymId(params: {
  activeGymId?: string | null;
  requestedGymId?: string | null;
  isSuperAdmin?: boolean;
}): string {
  const { activeGymId, requestedGymId, isSuperAdmin = false } = params;

  if (isSuperAdmin && !activeGymId) {
    if (!requestedGymId) {
      throw new BadRequestException('Academia obrigatória para operação global');
    }
    return requestedGymId;
  }

  if (!activeGymId) {
    throw new BadRequestException('Tenant ativo obrigatório');
  }

  if (requestedGymId && requestedGymId !== activeGymId) {
    throw new NotFoundException('Academia não encontrada');
  }

  return activeGymId;
}
