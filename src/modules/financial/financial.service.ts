import { boundedLegacyRows, MAX_TENANT_PAGE_SIZE, pageResult, tenantPage, TenantPageRequest, TenantPage } from '../../common/pagination/tenant-keyset';
import { publicUserSelect } from '../../common/security/public-user-select';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ChargeStatus, Prisma, SubscriptionStatus, TransactionStatus, TransactionType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { CreateFinancialAccountDto } from './dto/create-financial-account.dto';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { CreateChargeDto } from './dto/create-charge.dto';
import { PayChargeDto } from './dto/pay-charge.dto';
import { materializeIronFiscalHandoff } from './fiscal-handoff.persistence';
import { tenantChargeReadSelect } from './charge-read-model';

type SubscriptionFilters = { studentId?: string; status?: string };
type ChargeFilters = SubscriptionFilters & { dueFrom?: string; dueTo?: string; overdue?: string };

const MAX_SERIALIZABLE_RETRIES = 3;
const MAX_PG_INT = 2147483647;
const MIN_PG_INT = -2147483648;

@Injectable()
export class FinancialService {
  private readonly audit: AuditService;

  constructor(private prisma: PrismaService) {
    this.audit = new AuditService(prisma);
  }

  private async withSerializableRetry<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 1; attempt <= MAX_SERIALIZABLE_RETRIES; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' || error.code === 'P2002');
        if (!retryable) throw error;
        if (attempt === MAX_SERIALIZABLE_RETRIES) {
          throw new ConflictException('Conflito financeiro; recarregue os dados e tente novamente');
        }
      }
    }
    throw new BadRequestException('Falha de concorrência financeira');
  }

  private requireGym(gymId: string) {
    if (typeof gymId !== 'string' || !gymId.trim()) {
      throw new BadRequestException('Academia ativa obrigatória');
    }
  }

  private validateMinorAmount(value: number, allowSigned = false) {
    if (!Number.isSafeInteger(value) || value > MAX_PG_INT ||
        value < (allowSigned ? MIN_PG_INT : 1)) {
      throw new BadRequestException('Valor financeiro em centavos inválido');
    }
  }

  private parseBooleanFilter(value: string | undefined, label: string) {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new BadRequestException(`${label} deve ser true ou false`);
  }

  private parseDateFilter(value: string | undefined, label: string) {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Data ${label} inválida`);
    }
    return date;
  }

  private parseEnumFilter<T extends string>(
    value: string | undefined,
    allowed: readonly T[],
    label: string,
  ): T | undefined {
    if (!value) return undefined;
    if (!allowed.includes(value as T)) {
      throw new BadRequestException(`${label} inválido`);
    }
    return value as T;
  }

  async createAccount(
    dto: CreateFinancialAccountDto,
    gymId: string,
    actorUserId?: string,
  ) {
    this.requireGym(gymId);
    this.validateMinorAmount(dto.initialBalance ?? 0, true);
    return this.withSerializableRetry(() => this.prisma.$transaction(async (tx) => {
      const gym = await tx.gym.findFirst({ where: { id: gymId, active: true } });
      if (!gym) {
        throw new NotFoundException('Academia não encontrada');
      }

      const account = await tx.financialAccount.create({
        data: {
          gymId,
          name: dto.name,
          type: dto.type,
          initialBalance: dto.initialBalance ?? 0,
        } as any,
      });

      await this.audit.record({
        gymId,
        userId: actorUserId ?? null,
        action: 'FINANCIAL_ACCOUNT_CREATED',
        entity: 'FinancialAccount',
        entityId: account.id,
        next: {
          name: account.name,
          type: account.type,
          initialBalance: account.initialBalance,
          active: account.active,
        },
      }, tx);

      return account;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  async findAllAccounts(gymId: string) {
    return this.prisma.financialAccount.findMany({
      where: { gymId, active: true },
    });
  }

  async createSubscription(
    dto: CreateSubscriptionDto,
    gymId: string,
    actorUserId?: string,
  ) {
    this.requireGym(gymId);
    this.validateMinorAmount(dto.amount);
    return this.withSerializableRetry(() => this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findFirst({
        where: { id: dto.studentId, gymId },
      });

      if (!student) {
        throw new NotFoundException('Aluno não encontrado');
      }

      const subscription = await tx.subscription.create({
        data: {
          gymId,
          studentId: dto.studentId,
          planName: dto.planName,
          amount: dto.amount,
          nextBillingAt: dto.nextBillingAt ? new Date(dto.nextBillingAt) : null,
        } as any,
        include: { student: { include: { user: { select: publicUserSelect } } } },
      });

      await this.audit.record({
        gymId,
        userId: actorUserId ?? null,
        action: 'FINANCIAL_SUBSCRIPTION_CREATED',
        entity: 'Subscription',
        entityId: subscription.id,
        next: {
          studentId: subscription.studentId,
          planName: subscription.planName,
          amount: subscription.amount,
          status: subscription.status,
          nextBillingAt: subscription.nextBillingAt,
        },
      }, tx);

      return subscription;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  async findSubscriptions(gymId: string, filters: string | SubscriptionFilters = {}) {
    return boundedLegacyRows(await this.readSubscriptions(gymId, filters));
  }

  async findSubscriptionsPage(gymId: string, filters: SubscriptionFilters, request: TenantPageRequest) {
    const page = tenantPage(request, ['subscriptions', gymId, filters.studentId ?? null, filters.status ?? null]);
    return pageResult(await this.readSubscriptions(gymId, filters, page), page, row => row.startedAt);
  }

  private async readSubscriptions(gymId: string, filters: string | SubscriptionFilters, page?: TenantPage) {
    this.requireGym(gymId);
    const normalized =
      typeof filters === 'string' ? { studentId: filters } : filters;
    const status = this.parseEnumFilter(
      normalized.status,
      Object.values(SubscriptionStatus),
      'Status da assinatura',
    );
    return this.prisma.subscription.findMany({
      where: {
        gymId,
        ...(normalized.studentId ? { studentId: normalized.studentId } : {}),
        ...(status ? { status } : {}),
        ...(page?.after?.date ? { OR: [
          { startedAt: { lt: page.after.date } },
          { startedAt: page.after.date, id: { lt: page.after.id } },
        ] } : {}),
      },
      include: { student: { include: { user: { select: publicUserSelect } } } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: (page?.limit ?? MAX_TENANT_PAGE_SIZE) + 1,
    });
  }

  async createCharge(
    dto: CreateChargeDto,
    gymId: string,
    actorUserId?: string,
  ) {
    this.requireGym(gymId);
    this.validateMinorAmount(dto.amount);
    return this.withSerializableRetry(() => this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findFirst({
        where: { id: dto.studentId, gymId },
      });

      if (!student) {
        throw new NotFoundException('Aluno não encontrado');
      }

      if (dto.subscriptionId) {
        const subscription = await tx.subscription.findFirst({
          where: {
            id: dto.subscriptionId,
            gymId,
            studentId: dto.studentId,
          },
        });
        if (!subscription) {
          throw new NotFoundException('Assinatura não encontrada');
        }
      }

      const charge = await tx.charge.create({
        data: {
          gymId,
          studentId: dto.studentId,
          subscriptionId: dto.subscriptionId,
          amount: dto.amount,
          dueDate: new Date(dto.dueDate),
          paymentMethod: dto.paymentMethod,
        } as any,
      });

      await this.audit.record({
        gymId,
        userId: actorUserId ?? null,
        action: 'FINANCIAL_CHARGE_CREATED',
        entity: 'Charge',
        entityId: charge.id,
        next: {
          studentId: charge.studentId,
          subscriptionId: charge.subscriptionId,
          amount: charge.amount,
          dueDate: charge.dueDate,
          status: charge.status,
          paymentMethod: charge.paymentMethod,
        },
      }, tx);

      return charge;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  async payCharge(
    chargeId: string,
    dto: PayChargeDto,
    gymId: string,
    actorUserId?: string,
    verifiedProviderEvidence?: { connectionId: string; paymentRef: string },
    transaction?: Prisma.TransactionClient,
  ) {
    this.requireGym(gymId);
    const settle = async (tx: Prisma.TransactionClient) => {
          const charge = await tx.charge.findFirst({
            where: { id: chargeId, gymId },
            include: { student: true, subscription: true },
          });

          if (!charge) {
            throw new NotFoundException('Cobrança não encontrada');
          }

          if (charge.student.gymId !== gymId) {
            throw new NotFoundException('Cobrança não encontrada');
          }

          if (
            charge.subscription &&
            (charge.subscription.gymId !== gymId ||
              charge.subscription.studentId !== charge.studentId)
          ) {
            throw new BadRequestException('Inconsistência entre cobrança e assinatura');
          }

          const account = await tx.financialAccount.findFirst({
            where: { id: dto.accountId, gymId, active: true },
          });
          if (!account) {
            throw new NotFoundException('Conta não encontrada');
          }

          const existingTransaction = await tx.financialTransaction.findFirst({
            where: { gymId, source: 'charge', sourceId: charge.id },
          });

          if (charge.status === 'PAID') {
            if (!existingTransaction) {
              throw new BadRequestException('Cobrança paga sem transação financeira correspondente');
            }
            const materialized = await materializeIronFiscalHandoff(tx, {
              gymId,
              chargeId: charge.id,
              transactionId: existingTransaction.id,
              studentId: charge.studentId,
              subscriptionId: charge.subscriptionId,
              amount: charge.amount,
              paidAt: charge.paidAt,
              paymentMethod: charge.paymentMethod,
            });
            return {
              charge,
              transaction: existingTransaction,
              fiscalHandoff: materialized.contract,
              fiscalHandoffRecordId: materialized.record.id,
              idempotent: true,
            };
          }

          if (charge.status === ChargeStatus.CANCELED || charge.status === ChargeStatus.REFUNDED) {
            throw new ConflictException('Cobrança cancelada ou estornada não pode receber nova baixa');
          }
          this.validateMinorAmount(charge.amount);
          if (existingTransaction) {
            throw new BadRequestException('Transação financeira duplicada para cobrança não paga');
          }

          // A hosted checkout is not proof of money received. The manual
          // endpoint cannot book a gateway-backed charge without server-side
          // verification of the canonical provider/connection.
          if (
            charge.gatewayRequestId &&
            (!verifiedProviderEvidence ||
              !verifiedProviderEvidence.paymentRef ||
              verifiedProviderEvidence.connectionId !== charge.gatewayConnectionId)
          ) {
            throw new ConflictException('Cobrança vinculada ao gateway exige confirmação verificada pelo provider');
          }

          const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
          if (Number.isNaN(paidAt.getTime())) throw new BadRequestException('Data de pagamento inválida');
          const updated = await tx.charge.updateMany({
            where: { id: charge.id, gymId, status: charge.status },
            data: {
              status: 'PAID',
              paidAt,
              paymentMethod: dto.paymentMethod || charge.paymentMethod,
            } as any,
          });

          if (updated.count !== 1) {
            const concurrentCharge = await tx.charge.findFirst({
              where: { id: charge.id, gymId },
              include: { student: true, subscription: true },
            });
            const concurrentTransaction = await tx.financialTransaction.findFirst({
              where: { gymId, source: 'charge', sourceId: charge.id },
            });
            if (concurrentCharge?.status === 'PAID' && concurrentTransaction) {
              const materialized = await materializeIronFiscalHandoff(tx, {
                gymId,
                chargeId: concurrentCharge.id,
                transactionId: concurrentTransaction.id,
                studentId: concurrentCharge.studentId,
                subscriptionId: concurrentCharge.subscriptionId,
                amount: concurrentCharge.amount,
                paidAt: concurrentCharge.paidAt,
                paymentMethod: concurrentCharge.paymentMethod,
              });
              return {
                charge: concurrentCharge,
                transaction: concurrentTransaction,
                fiscalHandoff: materialized.contract,
                fiscalHandoffRecordId: materialized.record.id,
                idempotent: true,
              };
            }
            throw new BadRequestException('Conflito ao processar pagamento');
          }

          const transaction = await tx.financialTransaction.create({
            data: {
              gymId,
              type: 'INCOME',
              accountId: account.id,
              description: `Mensalidade - ${charge.studentId.substring(0, 8)}...`,
              amount: charge.amount,
              paidAt,
              status: 'PAID',
              source: 'charge',
              sourceId: charge.id,
              studentId: charge.studentId,
              paymentMethod: dto.paymentMethod || charge.paymentMethod,
            } as any,
          });

          const updatedCharge = await tx.charge.findUnique({ where: { id: charge.id } });
          const materialized = await materializeIronFiscalHandoff(tx, {
            gymId,
            chargeId: charge.id,
            transactionId: transaction.id,
            studentId: charge.studentId,
            subscriptionId: charge.subscriptionId,
            amount: transaction.amount,
            paidAt: updatedCharge?.paidAt ?? paidAt,
            paymentMethod:
              updatedCharge?.paymentMethod ??
              dto.paymentMethod ??
              charge.paymentMethod,
          });
          const fiscalHandoff = materialized.contract;

          await this.audit.record({
            gymId,
            userId: actorUserId ?? null,
            action: 'FINANCIAL_CHARGE_PAID',
            entity: 'Charge',
            entityId: charge.id,
            previous: {
              status: charge.status,
              paidAt: charge.paidAt,
              paymentMethod: charge.paymentMethod,
            },
            next: {
              status: updatedCharge?.status,
              paidAt: updatedCharge?.paidAt,
              paymentMethod: updatedCharge?.paymentMethod,
              transactionId: transaction.id,
              accountId: account.id,
              amount: transaction.amount,
              fiscalHandoff,
              fiscalHandoffRecordId: materialized.record.id,
            },
          }, tx);

          await this.audit.record({
            gymId,
            userId: actorUserId ?? null,
            action: 'FISCAL_HANDOFF_PENDING_CAPABILITY',
            entity: 'Charge',
            entityId: charge.id,
            next: {
              ...fiscalHandoff,
              fiscalHandoffRecordId: materialized.record.id,
            },
          }, tx);

          return {
            charge: updatedCharge,
            transaction,
            fiscalHandoff,
            fiscalHandoffRecordId: materialized.record.id,
            idempotent: false,
          };
    };
    if (transaction) return settle(transaction);
    return this.withSerializableRetry(() => this.prisma.$transaction(
      settle, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ));
  }

  /**
   * Compensating ledger entry for a FULL provider-verified refund only.
   * Partial refunds / disputes do not acquire this authority.
   */
  async refundVerifiedGatewayCharge(
    chargeId: string,
    gymId: string,
    actorUserId: string | undefined,
    evidence: {
      connectionId: string;
      paymentRef: string;
      refundedAmount: number;
    },
  ) {
    this.requireGym(gymId);
    return this.withSerializableRetry(() =>
      this.prisma.$transaction(async (tx) => {
        const charge = await tx.charge.findFirst({
          where: { id: chargeId, gymId },
          include: { student: true },
        });
        if (!charge || charge.student.gymId !== gymId) {
          throw new NotFoundException('Cobrança não encontrada');
        }
        if (!charge.gatewayRequestId || !charge.gatewayChargeId ||
            charge.gatewayConnectionId !== evidence.connectionId ||
            !evidence.paymentRef ||
            !Number.isSafeInteger(evidence.refundedAmount) ||
            evidence.refundedAmount <= 0 ||
            evidence.refundedAmount !== charge.amount) {
          throw new ConflictException('Estorno sem comprovação integral da operação tenant');
        }
        const original = await tx.financialTransaction.findFirst({
          where: { gymId, source: 'charge', sourceId: charge.id },
        });
        if (!original || original.type !== 'INCOME' || original.status !== 'PAID' ||
            original.amount !== charge.amount || !original.accountId) {
          throw new ConflictException('Recebimento original não reconciliado para estorno');
        }
        const existing = await tx.financialTransaction.findFirst({
          where: { gymId, source: 'charge_refund', sourceId: charge.id },
        });
        if (charge.status === ChargeStatus.REFUNDED && existing) {
          return { chargeId, reversalTransactionId: existing.id, idempotent: true };
        }
        if (charge.status !== ChargeStatus.PAID || existing) {
          throw new ConflictException('Estado de estorno divergente do ledger');
        }
        const update = await tx.charge.updateMany({
          where: { id: charge.id, gymId, status: ChargeStatus.PAID },
          data: { status: ChargeStatus.REFUNDED },
        });
        if (update.count !== 1) {
          throw new ConflictException('Estorno concorrente, recarregue a cobrança');
        }
        const reversal = await tx.financialTransaction.create({
          data: {
            gymId,
            type: TransactionType.EXPENSE,
            accountId: original.accountId,
            description: 'Estorno integral verificado da cobrança ' + charge.id,
            amount: charge.amount,
            paidAt: new Date(),
            status: TransactionStatus.PAID,
            source: 'charge_refund',
            sourceId: charge.id,
            studentId: charge.studentId,
            paymentMethod: 'GATEWAY_REFUND',
          },
        });
        await this.audit.record({
          gymId, userId: actorUserId ?? null,
          action: 'FINANCIAL_GATEWAY_FULL_REFUND_VERIFIED',
          entity: 'Charge', entityId: charge.id,
          previous: { status: ChargeStatus.PAID, originalTransactionId: original.id },
          next: {
            status: ChargeStatus.REFUNDED,
            amount: charge.amount,
            providerConnectionId: evidence.connectionId,
            providerPaymentRef: evidence.paymentRef,
            reversalTransactionId: reversal.id,
            fiscalCancellationRequiresSeparateReconciliation: true,
          },
        }, tx);
        return {
          chargeId: charge.id,
          reversalTransactionId: reversal.id,
          idempotent: false,
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }),
    );
  }

  async findAllCharges(gymId: string, filters: string | ChargeFilters = {}) {
    return boundedLegacyRows(await this.readCharges(gymId, filters));
  }

  async findChargesPage(gymId: string, filters: ChargeFilters, request: TenantPageRequest) {
    const page = tenantPage(request, ['charges', gymId, filters.studentId ?? null, filters.status ?? null,
      filters.dueFrom ?? null, filters.dueTo ?? null, filters.overdue ?? null], true);
    return pageResult(await this.readCharges(gymId, filters, page), page, row => row.dueDate);
  }

  private async readCharges(gymId: string, filters: string | ChargeFilters, page?: TenantPage) {
    this.requireGym(gymId);
    const normalized =
      typeof filters === 'string' ? { studentId: filters } : filters;
    const status = this.parseEnumFilter(
      normalized.status,
      Object.values(ChargeStatus),
      'Status da cobrança',
    );
    const dueFrom = this.parseDateFilter(normalized.dueFrom, 'inicial');
    const dueTo = this.parseDateFilter(normalized.dueTo, 'final');
    const overdue = this.parseBooleanFilter(normalized.overdue, 'overdue');

    if (dueFrom && dueTo && dueFrom.getTime() > dueTo.getTime()) {
      throw new BadRequestException(
        'Data inicial não pode ser posterior a data final',
      );
    }
    if (overdue === true && status && status !== ChargeStatus.PENDING) {
      throw new BadRequestException(
        'Filtro de inadimplência exige cobrança PENDING',
      );
    }

    const dueDate = {
      ...(dueFrom ? { gte: dueFrom } : {}),
      ...(dueTo ? { lte: dueTo } : {}),
      ...(overdue === true ? { lt: new Date() } : {}),
    };
    const hasDueDateFilter = Object.keys(dueDate).length > 0;

    return this.prisma.charge.findMany({
      where: {
        gymId,
        ...(normalized.studentId ? { studentId: normalized.studentId } : {}),
        ...(overdue === true
          ? { status: ChargeStatus.PENDING }
          : status
            ? { status }
            : {}),
        ...(hasDueDateFilter ? { dueDate } : {}),
        ...(page?.after ? { AND: [page.after.date === null
          ? { dueDate: null, id: { lt: page.after.id } }
          : { OR: [
            { dueDate: { lt: page.after.date } },
            { dueDate: page.after.date, id: { lt: page.after.id } },
            { dueDate: null },
          ] }] } : {}),
        ...(overdue === false
          ? {
              NOT: {
                status: ChargeStatus.PENDING,
                dueDate: { lt: new Date() },
              },
            }
          : {}),
      },
      select: tenantChargeReadSelect,
      orderBy: [{ dueDate: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: (page?.limit ?? MAX_TENANT_PAGE_SIZE) + 1,
    });
  }

  async findTransactions(
    gymId: string,
    filters: {
      studentId?: string;
      accountId?: string;
      status?: string;
      type?: string;
      from?: string;
      to?: string;
    } = {},
  ) {
    const status = this.parseEnumFilter(
      filters.status,
      Object.values(TransactionStatus),
      'Status da transação',
    );
    const type = this.parseEnumFilter(
      filters.type,
      Object.values(TransactionType),
      'Tipo da transação',
    );
    const from = this.parseDateFilter(filters.from, 'inicial');
    const to = this.parseDateFilter(filters.to, 'final');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'Data inicial não pode ser posterior a data final',
      );
    }

    return this.prisma.financialTransaction.findMany({
      where: {
        gymId,
        ...(filters.studentId ? { studentId: filters.studentId } : {}),
        ...(filters.accountId ? { accountId: filters.accountId } : {}),
        ...(status ? { status } : {}),
        ...(type ? { type } : {}),
        ...(from || to
          ? {
              paidAt: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
      take: 500,
      select: {
        id: true,
        type: true,
        accountId: true,
        description: true,
        amount: true,
        dueDate: true,
        paidAt: true,
        status: true,
        source: true,
        sourceId: true,
        studentId: true,
        paymentMethod: true,
        receiptUrl: true,
        createdAt: true,
        account: {
          select: {
            id: true,
            name: true,
            type: true,
          },
        },
      },
    });
  }
}
