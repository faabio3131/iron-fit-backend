"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FinancialService = void 0;
const public_user_select_1 = require("../../common/security/public-user-select");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../prisma/prisma.service");
const audit_service_1 = require("../../common/audit/audit.service");
const fiscal_handoff_persistence_1 = require("./fiscal-handoff.persistence");
const charge_read_model_1 = require("./charge-read-model");
const MAX_SERIALIZABLE_RETRIES = 3;
let FinancialService = class FinancialService {
    prisma;
    audit;
    constructor(prisma) {
        this.prisma = prisma;
        this.audit = new audit_service_1.AuditService(prisma);
    }
    async withSerializableRetry(operation) {
        for (let attempt = 1; attempt <= MAX_SERIALIZABLE_RETRIES; attempt += 1) {
            try {
                return await operation();
            }
            catch (error) {
                const retryable = error instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                    (error.code === 'P2034' || error.code === 'P2002');
                if (!retryable || attempt === MAX_SERIALIZABLE_RETRIES) {
                    throw error;
                }
            }
        }
        throw new common_1.BadRequestException('Falha de concorrência financeira');
    }
    parseBooleanFilter(value, label) {
        if (value === undefined)
            return undefined;
        if (value === 'true')
            return true;
        if (value === 'false')
            return false;
        throw new common_1.BadRequestException(`${label} deve ser true ou false`);
    }
    parseDateFilter(value, label) {
        if (!value)
            return undefined;
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            throw new common_1.BadRequestException(`Data ${label} inválida`);
        }
        return date;
    }
    parseEnumFilter(value, allowed, label) {
        if (!value)
            return undefined;
        if (!allowed.includes(value)) {
            throw new common_1.BadRequestException(`${label} inválido`);
        }
        return value;
    }
    async createAccount(dto, gymId, actorUserId) {
        const gym = await this.prisma.gym.findFirst({ where: { id: gymId, active: true } });
        if (!gym) {
            throw new common_1.NotFoundException('Academia não encontrada');
        }
        const account = await this.prisma.financialAccount.create({
            data: {
                gymId,
                name: dto.name,
                type: dto.type,
                initialBalance: dto.initialBalance ?? 0,
            },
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
        });
        return account;
    }
    async findAllAccounts(gymId) {
        return this.prisma.financialAccount.findMany({
            where: { gymId, active: true },
        });
    }
    async createSubscription(dto, gymId, actorUserId) {
        const student = await this.prisma.student.findFirst({
            where: { id: dto.studentId, gymId },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        const subscription = await this.prisma.subscription.create({
            data: {
                gymId,
                studentId: dto.studentId,
                planName: dto.planName,
                amount: dto.amount,
                nextBillingAt: dto.nextBillingAt ? new Date(dto.nextBillingAt) : null,
            },
            include: { student: { include: { user: { select: public_user_select_1.publicUserSelect } } } },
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
        });
        return subscription;
    }
    async findSubscriptions(gymId, filters = {}) {
        const normalized = typeof filters === 'string' ? { studentId: filters } : filters;
        const status = this.parseEnumFilter(normalized.status, Object.values(client_1.SubscriptionStatus), 'Status da assinatura');
        return this.prisma.subscription.findMany({
            where: {
                gymId,
                ...(normalized.studentId ? { studentId: normalized.studentId } : {}),
                ...(status ? { status } : {}),
            },
            include: { student: { include: { user: { select: public_user_select_1.publicUserSelect } } } },
            orderBy: { startedAt: 'desc' },
        });
    }
    async createCharge(dto, gymId, actorUserId) {
        const student = await this.prisma.student.findFirst({
            where: { id: dto.studentId, gymId },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        if (dto.subscriptionId) {
            const subscription = await this.prisma.subscription.findFirst({
                where: {
                    id: dto.subscriptionId,
                    gymId,
                    studentId: dto.studentId,
                },
            });
            if (!subscription) {
                throw new common_1.NotFoundException('Assinatura não encontrada');
            }
        }
        const charge = await this.prisma.charge.create({
            data: {
                gymId,
                studentId: dto.studentId,
                subscriptionId: dto.subscriptionId,
                amount: dto.amount,
                dueDate: new Date(dto.dueDate),
                paymentMethod: dto.paymentMethod,
            },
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
        });
        return charge;
    }
    async payCharge(chargeId, dto, gymId, actorUserId, verifiedProviderEvidence, transaction) {
        const settle = async (tx) => {
            const charge = await tx.charge.findFirst({
                where: { id: chargeId, gymId },
                include: { student: true, subscription: true },
            });
            if (!charge) {
                throw new common_1.NotFoundException('Cobrança não encontrada');
            }
            if (charge.student.gymId !== gymId) {
                throw new common_1.NotFoundException('Cobrança não encontrada');
            }
            if (charge.subscription &&
                (charge.subscription.gymId !== gymId ||
                    charge.subscription.studentId !== charge.studentId)) {
                throw new common_1.BadRequestException('Inconsistência entre cobrança e assinatura');
            }
            const account = await tx.financialAccount.findFirst({
                where: { id: dto.accountId, gymId, active: true },
            });
            if (!account) {
                throw new common_1.NotFoundException('Conta não encontrada');
            }
            const existingTransaction = await tx.financialTransaction.findFirst({
                where: { gymId, source: 'charge', sourceId: charge.id },
            });
            if (charge.status === 'PAID') {
                if (!existingTransaction) {
                    throw new common_1.BadRequestException('Cobrança paga sem transação financeira correspondente');
                }
                const materialized = await (0, fiscal_handoff_persistence_1.materializeIronFiscalHandoff)(tx, {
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
            if (existingTransaction) {
                throw new common_1.BadRequestException('Transação financeira duplicada para cobrança não paga');
            }
            if (charge.gatewayRequestId &&
                (!verifiedProviderEvidence ||
                    !verifiedProviderEvidence.paymentRef ||
                    verifiedProviderEvidence.connectionId !== charge.gatewayConnectionId)) {
                throw new common_1.ConflictException('Cobrança vinculada ao gateway exige confirmação verificada pelo provider');
            }
            const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
            const updated = await tx.charge.updateMany({
                where: { id: charge.id, gymId, status: { not: 'PAID' } },
                data: {
                    status: 'PAID',
                    paidAt,
                    paymentMethod: dto.paymentMethod || charge.paymentMethod,
                },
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
                    const materialized = await (0, fiscal_handoff_persistence_1.materializeIronFiscalHandoff)(tx, {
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
                throw new common_1.BadRequestException('Conflito ao processar pagamento');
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
                },
            });
            const updatedCharge = await tx.charge.findUnique({ where: { id: charge.id } });
            const materialized = await (0, fiscal_handoff_persistence_1.materializeIronFiscalHandoff)(tx, {
                gymId,
                chargeId: charge.id,
                transactionId: transaction.id,
                studentId: charge.studentId,
                subscriptionId: charge.subscriptionId,
                amount: transaction.amount,
                paidAt: updatedCharge?.paidAt ?? paidAt,
                paymentMethod: updatedCharge?.paymentMethod ??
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
        if (transaction)
            return settle(transaction);
        return this.withSerializableRetry(() => this.prisma.$transaction(settle, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable }));
    }
    async refundVerifiedGatewayCharge(chargeId, gymId, actorUserId, evidence) {
        return this.withSerializableRetry(() => this.prisma.$transaction(async (tx) => {
            const charge = await tx.charge.findFirst({
                where: { id: chargeId, gymId },
                include: { student: true },
            });
            if (!charge || charge.student.gymId !== gymId) {
                throw new common_1.NotFoundException('Cobrança não encontrada');
            }
            if (!charge.gatewayRequestId || !charge.gatewayChargeId ||
                charge.gatewayConnectionId !== evidence.connectionId ||
                !evidence.paymentRef ||
                !Number.isSafeInteger(evidence.refundedAmount) ||
                evidence.refundedAmount <= 0 ||
                evidence.refundedAmount !== charge.amount) {
                throw new common_1.ConflictException('Estorno sem comprovação integral da operação tenant');
            }
            const original = await tx.financialTransaction.findFirst({
                where: { gymId, source: 'charge', sourceId: charge.id },
            });
            if (!original || original.type !== 'INCOME' || original.status !== 'PAID' ||
                original.amount !== charge.amount || !original.accountId) {
                throw new common_1.ConflictException('Recebimento original não reconciliado para estorno');
            }
            const existing = await tx.financialTransaction.findFirst({
                where: { gymId, source: 'charge_refund', sourceId: charge.id },
            });
            if (charge.status === client_1.ChargeStatus.REFUNDED && existing) {
                return { chargeId, reversalTransactionId: existing.id, idempotent: true };
            }
            if (charge.status !== client_1.ChargeStatus.PAID || existing) {
                throw new common_1.ConflictException('Estado de estorno divergente do ledger');
            }
            const update = await tx.charge.updateMany({
                where: { id: charge.id, gymId, status: client_1.ChargeStatus.PAID },
                data: { status: client_1.ChargeStatus.REFUNDED },
            });
            if (update.count !== 1) {
                throw new common_1.ConflictException('Estorno concorrente, recarregue a cobrança');
            }
            const reversal = await tx.financialTransaction.create({
                data: {
                    gymId,
                    type: client_1.TransactionType.EXPENSE,
                    accountId: original.accountId,
                    description: 'Estorno integral verificado da cobrança ' + charge.id,
                    amount: charge.amount,
                    paidAt: new Date(),
                    status: client_1.TransactionStatus.PAID,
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
                previous: { status: client_1.ChargeStatus.PAID, originalTransactionId: original.id },
                next: {
                    status: client_1.ChargeStatus.REFUNDED,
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
        }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable }));
    }
    async findAllCharges(gymId, filters = {}) {
        const normalized = typeof filters === 'string' ? { studentId: filters } : filters;
        const status = this.parseEnumFilter(normalized.status, Object.values(client_1.ChargeStatus), 'Status da cobrança');
        const dueFrom = this.parseDateFilter(normalized.dueFrom, 'inicial');
        const dueTo = this.parseDateFilter(normalized.dueTo, 'final');
        const overdue = this.parseBooleanFilter(normalized.overdue, 'overdue');
        if (dueFrom && dueTo && dueFrom.getTime() > dueTo.getTime()) {
            throw new common_1.BadRequestException('Data inicial não pode ser posterior a data final');
        }
        if (overdue === true && status && status !== client_1.ChargeStatus.PENDING) {
            throw new common_1.BadRequestException('Filtro de inadimplência exige cobrança PENDING');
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
                    ? { status: client_1.ChargeStatus.PENDING }
                    : status
                        ? { status }
                        : {}),
                ...(hasDueDateFilter ? { dueDate } : {}),
                ...(overdue === false
                    ? {
                        NOT: {
                            status: client_1.ChargeStatus.PENDING,
                            dueDate: { lt: new Date() },
                        },
                    }
                    : {}),
            },
            select: charge_read_model_1.tenantChargeReadSelect,
            orderBy: { dueDate: 'desc' },
        });
    }
    async findTransactions(gymId, filters = {}) {
        const status = this.parseEnumFilter(filters.status, Object.values(client_1.TransactionStatus), 'Status da transação');
        const type = this.parseEnumFilter(filters.type, Object.values(client_1.TransactionType), 'Tipo da transação');
        const from = this.parseDateFilter(filters.from, 'inicial');
        const to = this.parseDateFilter(filters.to, 'final');
        if (from && to && from.getTime() > to.getTime()) {
            throw new common_1.BadRequestException('Data inicial não pode ser posterior a data final');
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
};
exports.FinancialService = FinancialService;
exports.FinancialService = FinancialService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], FinancialService);
//# sourceMappingURL=financial.service.js.map