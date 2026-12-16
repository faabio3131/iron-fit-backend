import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  IntegrationBreakGlassOperation,
  IntegrationBreakGlassStatus,
  IntegrationConnectionStatus,
  IntegrationEnvironment,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthSecurityService } from '../auth/auth-security.service';
import {
  IntegrationBreakGlassApproveDto,
  IntegrationBreakGlassExecuteDto,
  IntegrationBreakGlassRequestDto,
  IntegrationBreakGlassRevokeDto,
} from './dto/integration-break-glass.dto';
import { IntegrationCredentialProbeRegistry } from './provider-credential-probe.registry';
import { IntegrationRuntimeEnvironmentService } from './runtime-environment.service';
import {
  INTEGRATION_SECRET_VAULT,
  IntegrationSecretValue,
  IntegrationSecretVaultPort,
} from './secrets/integration-secret-vault.port';

const SECRET_REASON_PATTERN =
  /(-----BEGIN[^\n]{0,40}PRIVATE KEY-----|\bBearer\s+\S+|\b(?:api[_ -]?key|token|secret|password|authorization)\s*[:=]\s*\S+|\b(?:sk|rk)-[A-Za-z0-9_-]{16,})/i;

type BreakGlassStepUp =
  | IntegrationBreakGlassRequestDto
  | IntegrationBreakGlassApproveDto
  | IntegrationBreakGlassExecuteDto
  | IntegrationBreakGlassRevokeDto;

@Injectable()
export class IntegrationBreakGlassService {
  private readonly logger = new Logger(IntegrationBreakGlassService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly authSecurity: AuthSecurityService,
    private readonly runtime: IntegrationRuntimeEnvironmentService,
    private readonly probes: IntegrationCredentialProbeRegistry,
    private readonly audit: AuditService,
    @Inject(INTEGRATION_SECRET_VAULT)
    private readonly vault: IntegrationSecretVaultPort,
  ) {}

  private async assertBreakGlassStepUp(
    userId: string,
    dto: BreakGlassStepUp,
  ) {
    const user = await this.authSecurity.assertStepUp(
      userId,
      dto.currentPassword,
      dto.mfaCode,
      dto.recoveryCode,
    );
    if (!user.mfaEnabled) {
      throw new ForbiddenException(
        'Break-glass exige MFA habilitado para o administrador',
      );
    }
    return user;
  }

  private assertSafeReason(reason: string) {
    const normalized = reason.trim();
    if (SECRET_REASON_PATTERN.test(normalized)) {
      throw new ConflictException(
        'Motivo de break-glass não pode conter credenciais ou segredos',
      );
    }
    return normalized;
  }

  private async expireStale() {
    const now = new Date();
    await this.prisma.integrationBreakGlassGrant.updateMany({
      where: {
        status: { in: [IntegrationBreakGlassStatus.APPROVED, IntegrationBreakGlassStatus.EXECUTING] },
        expiresAt: { lte: now },
        connection: { environment: this.runtime.current() as IntegrationEnvironment },
      },
      data: {
        status: IntegrationBreakGlassStatus.EXPIRED,
      },
    });
  }

  private safeView(grant: any, providerCode?: string | null) {
    return {
      id: grant.id,
      connectionId: grant.integrationConnectionId,
      providerCode: providerCode ?? null,
      operation: grant.operation,
      reason: grant.reason,
      status: grant.status,
      requestedTtlSeconds: grant.requestedTtlSeconds,
      requestedByUserId: grant.requestedByUserId,
      approvedByUserId: grant.approvedByUserId ?? null,
      approvedAt: grant.approvedAt ?? null,
      expiresAt: grant.expiresAt ?? null,
      executionStartedAt: grant.executionStartedAt ?? null,
      consumedAt: grant.consumedAt ?? null,
      failedAt: grant.failedAt ?? null,
      revokedAt: grant.revokedAt ?? null,
      createdAt: grant.createdAt,
      updatedAt: grant.updatedAt,
    };
  }

  private async requireConnection(
    connectionId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const environment = this.runtime.current() as IntegrationEnvironment;
    const connection = await db.integrationConnection.findFirst({
      where: {
        id: connectionId,
        environment,
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
        secretRevokedAt: null,
      },
    });

    if (
      !connection
      || !connection.secretReference
      || !connection.secretVersion
      || !connection.secretRotatedAt
    ) {
      throw new NotFoundException(
        'Connection elegível para break-glass não encontrada no ambiente ativo',
      );
    }

    if (
      connection.secretExpiresAt
      && connection.secretExpiresAt <= new Date()
    ) {
      throw new ConflictException(
        'Credencial expirada não pode ser usada em break-glass',
      );
    }

    return connection;
  }

  async list() {
    await this.expireStale();
    const environment = this.runtime.current() as IntegrationEnvironment;
    const grants = await this.prisma.integrationBreakGlassGrant.findMany({
      where: {
        connection: { environment },
      },
      include: {
        connection: {
          select: { providerCode: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return grants.map((grant) =>
      this.safeView(grant, grant.connection?.providerCode),
    );
  }

  async request(
    userId: string,
    dto: IntegrationBreakGlassRequestDto,
  ) {
    await this.assertBreakGlassStepUp(userId, dto);
    await this.expireStale();
    const reason = this.assertSafeReason(dto.reason);
    if (dto.operation !== IntegrationBreakGlassOperation.PROVIDER_VERIFY) {
      throw new ConflictException(
        'Operação break-glass não autorizada',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const connection = await this.requireConnection(dto.connectionId, tx);
      this.probes.require(connection.providerCode);
      const grant = await tx.integrationBreakGlassGrant.create({
        data: {
          integrationConnectionId: connection.id,
          operation: dto.operation as IntegrationBreakGlassOperation,
          reason,
          requestedTtlSeconds: dto.ttlSeconds,
          requestedByUserId: userId,
          status: IntegrationBreakGlassStatus.REQUESTED,
        },
      });
      await this.audit.record({
        gymId: connection.gymId,
        userId,
        action: 'INTEGRATION_BREAK_GLASS_REQUESTED',
        entity: 'IntegrationBreakGlassGrant',
        entityId: grant.id,
        next: {
          connectionId: connection.id,
          providerCode: connection.providerCode,
          operation: grant.operation,
          requestedTtlSeconds: grant.requestedTtlSeconds,
        },
      }, tx);
      return this.safeView(grant, connection.providerCode);
    });
  }

  async approve(
    grantId: string,
    userId: string,
    dto: IntegrationBreakGlassApproveDto,
  ) {
    await this.assertBreakGlassStepUp(userId, dto);
    await this.expireStale();

    return this.prisma.$transaction(async (tx) => {
      const grant = await tx.integrationBreakGlassGrant.findUnique({
        where: { id: grantId },
      });
      if (!grant) throw new NotFoundException('Break-glass request inexistente');
      if (grant.requestedByUserId === userId) {
        throw new ForbiddenException(
          'Solicitante não pode aprovar o próprio break-glass',
        );
      }
      if (grant.status !== IntegrationBreakGlassStatus.REQUESTED) {
        throw new ConflictException(
          'Break-glass não esta pendente de aprovação',
        );
      }

      const connection = await this.requireConnection(
        grant.integrationConnectionId,
        tx,
      );
      const now = new Date();
      const expiresAt = new Date(
        now.getTime() + grant.requestedTtlSeconds * 1000,
      );

      const changed = await tx.integrationBreakGlassGrant.updateMany({
        where: {
          id: grant.id,
          status: IntegrationBreakGlassStatus.REQUESTED,
          requestedByUserId: { not: userId },
          approvedByUserId: null,
          connection: { environment: connection.environment },
        },
        data: {
          status: IntegrationBreakGlassStatus.APPROVED,
          approvedByUserId: userId,
          approvedAt: now,
          expiresAt,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'Break-glass mudou durante aprovação',
        );
      }

      const approved = await tx.integrationBreakGlassGrant.findUniqueOrThrow({
        where: { id: grant.id },
      });

      await this.audit.record({
        gymId: connection.gymId,
        userId,
        action: 'INTEGRATION_BREAK_GLASS_APPROVED',
        entity: 'IntegrationBreakGlassGrant',
        entityId: grant.id,
        next: {
          connectionId: connection.id,
          providerCode: connection.providerCode,
          operation: grant.operation,
          expiresAt,
          distinctApprover: true,
        },
      }, tx);

      return this.safeView(approved, connection.providerCode);
    });
  }

  async execute(
    grantId: string,
    userId: string,
    dto: IntegrationBreakGlassExecuteDto,
  ) {
    await this.assertBreakGlassStepUp(userId, dto);
    await this.expireStale();

    const grant = await this.prisma.integrationBreakGlassGrant.findUnique({
      where: { id: grantId },
    });
    if (!grant) throw new NotFoundException('Break-glass request inexistente');
    if (grant.requestedByUserId !== userId) {
      throw new ForbiddenException(
        'Somente o solicitante pode consumir o grant aprovado',
      );
    }
    if (
      grant.status !== IntegrationBreakGlassStatus.APPROVED
      || !grant.approvedByUserId
      || grant.approvedByUserId === userId
      || !grant.expiresAt
      || grant.expiresAt <= new Date()
    ) {
      throw new ConflictException(
        'Break-glass não esta aprovado ou expirou',
      );
    }

    const connection = await this.requireConnection(
      grant.integrationConnectionId,
    );
    const secretReference = connection.secretReference;
    const secretVersion = connection.secretVersion;
    if (!secretReference || !secretVersion) {
      throw new ServiceUnavailableException(
        'Connection sem metadata de segredo para break-glass',
      );
    }
    const executionStartedAt = new Date();

    const claimed = await this.prisma.integrationBreakGlassGrant.updateMany({
      where: {
        id: grant.id,
        status: IntegrationBreakGlassStatus.APPROVED,
        requestedByUserId: userId,
        approvedByUserId: { not: userId },
        expiresAt: { gt: executionStartedAt },
      },
      data: {
        status: IntegrationBreakGlassStatus.EXECUTING,
        executionStartedAt,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException(
        'Break-glass já foi consumido, revogado ou expirou',
      );
    }

    try {
      const physical = await this.vault.getSecret(secretReference);
      if (physical.version !== secretVersion) {
        throw new ServiceUnavailableException(
          'Versão física diverge do estado canonico',
        );
      }
      if (physical.expiresAt && physical.expiresAt <= new Date()) {
        throw new ServiceUnavailableException('Segredo físico expirado');
      }

      if (grant.operation !== IntegrationBreakGlassOperation.PROVIDER_VERIFY) {
        throw new ServiceUnavailableException(
          'Operação break-glass sem handler governado',
        );
      }

      const usedAt = new Date();
      // Vault resolution may outlive the grant. Never begin a new provider
      // operation once authorization has expired or been revoked.
      const liveGrant = await this.prisma.integrationBreakGlassGrant.findFirst({
        where: { id: grant.id, status: IntegrationBreakGlassStatus.EXECUTING,
          executionStartedAt, expiresAt: { gt: usedAt },
          connection: { environment: this.runtime.current() as IntegrationEnvironment } },
        select: { id: true },
      });
      if (!liveGrant) throw new ConflictException('Break-glass expirou ou foi revogado');
      const touched = await this.prisma.integrationConnection.updateMany({
        where: {
          id: connection.id,
          secretReference: connection.secretReference,
          secretVersion: connection.secretVersion,
          secretRevokedAt: null,
          OR: [
            { secretExpiresAt: null },
            { secretExpiresAt: { gt: usedAt } },
          ],
        },
        data: {
          secretLastUsedAt: usedAt,
        },
      });
      if (touched.count !== 1) {
        throw new ServiceUnavailableException(
          'Credencial mudou, expirou ou foi revogada durante break-glass',
        );
      }

      const probe = this.probes.require(connection.providerCode);
      await probe.verify({
        providerCode: connection.providerCode,
        authModel: connection.authModel,
        capabilities: Array.isArray(connection.capabilities)
          ? connection.capabilities.filter(
              (value): value is string => typeof value === 'string',
            )
          : [],
        publicConfiguration:
          connection.publicConfiguration
          && typeof connection.publicConfiguration === 'object'
          && !Array.isArray(connection.publicConfiguration)
            ? connection.publicConfiguration as Record<string, unknown>
            : null,
        secret: new IntegrationSecretValue(physical.value),
      });

      const consumedAt = new Date();
      await this.prisma.$transaction(async (tx) => {
        const consumed = await tx.integrationBreakGlassGrant.updateMany({
          where: {
            id: grant.id,
            status: IntegrationBreakGlassStatus.EXECUTING,
            executionStartedAt,
            expiresAt: { gt: consumedAt },
          },
          data: {
            status: IntegrationBreakGlassStatus.CONSUMED,
            consumedAt,
          },
        });
        if (consumed.count !== 1) {
          throw new ConflictException(
            'Break-glass mudou durante consumo',
          );
        }

        const verified = await tx.integrationConnection.updateMany({
          where: {
            id: connection.id,
            secretReference,
            secretVersion,
            secretRevokedAt: null,
          },
          data: {
            lastVerifiedAt: consumedAt,
          },
        });
        if (verified.count !== 1) {
          throw new ConflictException(
            'Credencial mudou durante conclusão do break-glass',
          );
        }

        await this.audit.record(
          {
            gymId: connection.gymId,
            userId,
            action: 'INTEGRATION_BREAK_GLASS_CONSUMED',
            entity: 'IntegrationBreakGlassGrant',
            entityId: grant.id,
            next: {
              connectionId: connection.id,
              providerCode: connection.providerCode,
              operation: grant.operation,
              consumedAt,
            },
          },
          tx,
        );
      });

      return {
        id: grant.id,
        operation: grant.operation,
        status: IntegrationBreakGlassStatus.CONSUMED,
        executed: true,
        consumedAt,
      };
    } catch (error) {
      const failedAt = new Date();
      // Commit terminal state and audit together. A failed audit rolls the
      // transition back; the grant still cannot replay and expires on the
      // next recovery pass. Preserve the original provider/domain error.
      try {
        await this.prisma.$transaction(async tx => {
          const failed = await tx.integrationBreakGlassGrant.updateMany({
            where: { id: grant.id, status: IntegrationBreakGlassStatus.EXECUTING, executionStartedAt },
            data: { status: IntegrationBreakGlassStatus.FAILED, failedAt },
          });
          if (failed.count !== 1) return; // revocation/recovery already won
          await this.audit.record({
            gymId: connection.gymId, userId, action: 'INTEGRATION_BREAK_GLASS_FAILED',
            entity: 'IntegrationBreakGlassGrant', entityId: grant.id,
            next: { connectionId: connection.id, providerCode: connection.providerCode,
              operation: grant.operation, failedAt, errorCode: 'GOVERNED_OPERATION_FAILED' },
          }, tx);
        });
      } catch {
        // The original failure is authoritative; never replay the operation.
        // Stale EXECUTING grants are retired by expireStale.
        this.logger.warn('INTEGRATION_BREAK_GLASS_FAILURE_AUDIT_UNAVAILABLE; recovery required');
      }
      throw error;
    }
  }

  async revoke(
    grantId: string,
    userId: string,
    dto: IntegrationBreakGlassRevokeDto,
  ) {
    await this.assertBreakGlassStepUp(userId, dto);
    await this.expireStale();
    const reason = this.assertSafeReason(dto.reason);

    const environment = this.runtime.current() as IntegrationEnvironment;
    return this.prisma.$transaction(async (tx) => {
      // Revocation never uses the secret. Expired, rotated, disabled or
      // revoked credentials must not prevent an emergency grant revocation.
      const grant = await tx.integrationBreakGlassGrant.findFirst({
        where: { id: grantId, connection: { environment } },
        include: {
          connection: { select: { id: true, gymId: true, providerCode: true } },
        },
      });
      if (!grant) throw new NotFoundException('Break-glass request inexistente');

      const connection = grant.connection;
      const revokedAt = new Date();
      const changed = await tx.integrationBreakGlassGrant.updateMany({
        where: {
          id: grant.id,
          connection: { environment },
          status: {
            in: [
              IntegrationBreakGlassStatus.REQUESTED,
              IntegrationBreakGlassStatus.APPROVED,
              IntegrationBreakGlassStatus.EXECUTING,
            ],
          },
        },
        data: {
          status: IntegrationBreakGlassStatus.REVOKED,
          revokedAt,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException('Break-glass não pode mais ser revogado');
      }

      await this.audit.record({
        gymId: connection.gymId,
        userId,
        action: 'INTEGRATION_BREAK_GLASS_REVOKED',
        entity: 'IntegrationBreakGlassGrant',
        entityId: grant.id,
        next: {
          connectionId: connection.id,
          providerCode: connection.providerCode,
          revokedAt,
          revokeReason: reason,
        },
      }, tx);

      const revoked = await tx.integrationBreakGlassGrant.findUniqueOrThrow({
        where: { id: grant.id },
      });
      return this.safeView(revoked, connection.providerCode);
    });
  }
}
