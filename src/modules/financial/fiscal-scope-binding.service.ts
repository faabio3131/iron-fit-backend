import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationEnvironment, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthSecurityService } from '../auth/auth-security.service';
import { IntegrationRuntimeEnvironmentService } from '../integrations/runtime-environment.service';
import { UpsertFiscalScopeBindingDto } from './dto/upsert-fiscal-scope-binding.dto';

function externalScopeId(raw: string, field: string): string {
  const value = raw.trim();
  if (
    !value ||
    value.length > 128 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    throw new ConflictException(field + ' inválido');
  }
  return value;
}

@Injectable()
export class FiscalScopeBindingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: IntegrationRuntimeEnvironmentService,
    private readonly authSecurity: AuthSecurityService,
    private readonly audit: AuditService,
  ) {}

  async upsert(
    gymId: string,
    userId: string,
    dto: UpsertFiscalScopeBindingDto,
  ) {
    await this.authSecurity.assertStepUp(
      userId,
      dto.currentPassword,
      dto.mfaCode,
      dto.recoveryCode,
    );
    const environment =
      this.runtime.current() as IntegrationEnvironment;
    const externalTenantId = externalScopeId(
      dto.externalTenantId,
      'Fiscal externalTenantId',
    );
    const externalUnitId = externalScopeId(
      dto.externalUnitId,
      'Fiscal externalUnitId',
    );

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
            const occupied = await tx.fiscalScopeBinding.findFirst({
              where: { environment, externalTenantId, externalUnitId, active: true, gymId: { not: gymId } },
              select: { id: true },
            });
            if (occupied) throw new ConflictException('Escopo fiscal externo já vinculado neste ambiente');
            const previous = await tx.fiscalScopeBinding.findUnique({
              where: {
                gymId_environment: {
                  gymId,
                  environment,
                },
              },
            });

            const binding = await tx.fiscalScopeBinding.upsert({
              where: {
                gymId_environment: {
                  gymId,
                  environment,
                },
              },
              create: {
                gymId,
                environment,
                externalTenantId,
                externalUnitId,
                active: true,
                createdByUserId: userId,
              },
              update: {
                externalTenantId,
                externalUnitId,
                active: true,
              },
            });

            await this.audit.record({
              gymId,
              userId,
              action: previous
                ? 'FISCAL_SCOPE_BINDING_UPDATED'
                : 'FISCAL_SCOPE_BINDING_CREATED',
              entity: 'FiscalScopeBinding',
              entityId: binding.id,
              previous: previous
                ? {
                    externalTenantId: previous.externalTenantId,
                    externalUnitId: previous.externalUnitId,
                    active: previous.active,
                  }
                : undefined,
              next: {
                environment,
                externalTenantId,
                externalUnitId,
                active: true,
              },
            }, tx);

            return {
              id: binding.id,
              gymId: binding.gymId,
              environment: binding.environment,
              externalTenantId: binding.externalTenantId,
              externalUnitId: binding.externalUnitId,
              active: binding.active,
              updatedAt: binding.updatedAt,
            };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === 'P2034' && attempt < 3) continue;
          if (error.code === 'P2002' || error.code === 'P2034') {
            throw new ConflictException('Escopo fiscal concorrente ou já vinculado neste ambiente');
          }
        }
        throw error;
      }
    }
    throw new ConflictException('Conflito de escopo fiscal');
  }

  async resolve(gymId: string) {
    const environment =
      this.runtime.current() as IntegrationEnvironment;
    const binding = await this.prisma.fiscalScopeBinding.findUnique({
      where: {
        gymId_environment: {
          gymId,
          environment,
        },
      },
    });
    if (!binding || !binding.active) {
      throw new NotFoundException(
        'Fiscal scope binding não configurado para tenant/ambiente',
      );
    }
    const duplicate = await this.prisma.fiscalScopeBinding.findFirst({
      where: { environment, externalTenantId: binding.externalTenantId,
        externalUnitId: binding.externalUnitId, active: true, gymId: { not: gymId } },
      select: { id: true },
    });
    if (duplicate) throw new ConflictException('Escopo fiscal externo ambíguo neste ambiente');
    return binding;
  }

  async getSafe(gymId: string) {
    const binding = await this.resolve(gymId);
    return {
      id: binding.id,
      gymId: binding.gymId,
      environment: binding.environment,
      externalTenantId: binding.externalTenantId,
      externalUnitId: binding.externalUnitId,
      active: binding.active,
      updatedAt: binding.updatedAt,
    };
  }
}
