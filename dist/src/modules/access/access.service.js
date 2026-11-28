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
exports.AccessService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../prisma/prisma.service");
const audit_service_1 = require("../../common/audit/audit.service");
const crypto_1 = require("crypto");
const SCAN_MAX_AGE_MS = 2 * 60 * 1000;
const NONCE_TTL_MS = 5 * 60 * 1000;
const ACCESS_EVENT_HISTORY_LIMIT = 200;
let AccessService = class AccessService {
    prisma;
    audit;
    constructor(prisma) {
        this.prisma = prisma;
        this.audit = new audit_service_1.AuditService(prisma);
    }
    hash(token) {
        return (0, crypto_1.createHash)('sha256').update(token).digest('hex');
    }
    hashesEqual(left, right) {
        const a = Buffer.from(left, 'hex');
        const b = Buffer.from(right, 'hex');
        return a.length === b.length && (0, crypto_1.timingSafeEqual)(a, b);
    }
    async recordEvent(params, db = this.prisma) {
        const event = await db.accessEvent.create({ data: {
                gymId: params.gymId, deviceId: params.deviceId, studentId: params.studentId ?? null,
                allowed: params.allowed, denialReason: params.denialReason ?? null, warning: params.warning ?? null,
                source: params.source ?? 'DEVICE_DECISION', actorUserId: params.actorUserId,
                requestId: params.requestId, requestFingerprint: params.requestFingerprint,
            } });
        await this.audit.record({
            gymId: params.gymId, userId: params.actorUserId ?? null, action: 'ACCESS_DECISION_RECORDED',
            entity: 'AccessEvent', entityId: event.id, next: {
                deviceId: params.deviceId, studentId: params.studentId ?? null, allowed: params.allowed,
                denialReason: params.denialReason ?? null, source: params.source ?? 'DEVICE_DECISION',
            },
        }, db);
        return event;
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
    async findRecentEvents(gymId, filters = {}) {
        const allowed = this.parseBooleanFilter(filters.allowed, 'allowed');
        const from = this.parseDateFilter(filters.from, 'inicial');
        const to = this.parseDateFilter(filters.to, 'final');
        if (from && to && from.getTime() > to.getTime()) {
            throw new common_1.BadRequestException('Data inicial não pode ser posterior à data final');
        }
        return this.prisma.accessEvent.findMany({
            where: {
                gymId,
                ...(filters.studentId ? { studentId: filters.studentId } : {}),
                ...(filters.deviceId ? { deviceId: filters.deviceId } : {}),
                ...(allowed !== undefined ? { allowed } : {}),
                ...(from || to
                    ? {
                        occurredAt: {
                            ...(from ? { gte: from } : {}),
                            ...(to ? { lte: to } : {}),
                        },
                    }
                    : {}),
            },
            orderBy: { occurredAt: 'desc' },
            take: ACCESS_EVENT_HISTORY_LIMIT,
            select: {
                id: true,
                deviceId: true,
                studentId: true,
                allowed: true,
                denialReason: true,
                occurredAt: true,
                student: {
                    select: {
                        id: true,
                        user: { select: { name: true, email: true } },
                    },
                },
                device: {
                    select: {
                        id: true,
                        name: true,
                        type: true,
                        active: true,
                    },
                },
            },
        });
    }
    async findCredentials(gymId, filters = {}) {
        const active = this.parseBooleanFilter(filters.active, 'active');
        const credentials = await this.prisma.accessCredential.findMany({
            where: {
                student: { gymId },
                ...(filters.studentId ? { studentId: filters.studentId } : {}),
                ...(active !== undefined ? { active } : {}),
            },
            take: 500,
            select: {
                id: true,
                studentId: true,
                type: true,
                active: true,
                expiresAt: true,
                student: {
                    select: {
                        id: true,
                        status: true,
                        user: { select: { name: true, email: true } },
                    },
                },
            },
        });
        const now = new Date();
        return credentials.map((credential) => ({
            ...credential,
            status: !credential.active
                ? 'INACTIVE'
                : credential.expiresAt && credential.expiresAt < now
                    ? 'EXPIRED'
                    : 'ACTIVE',
        }));
    }
    async revokeCredential(id, gymId, actorUserId) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                const credential = await tx.accessCredential.findFirst({
                    where: { id, student: { gymId } },
                    select: {
                        id: true,
                        studentId: true,
                        type: true,
                        active: true,
                        expiresAt: true,
                    },
                });
                if (!credential) {
                    throw new common_1.NotFoundException('Credencial não encontrada');
                }
                if (!credential.active) {
                    return { ...credential, status: 'INACTIVE' };
                }
                const revoked = await tx.accessCredential.update({
                    where: { id: credential.id, active: true, student: { gymId } },
                    data: { active: false },
                    select: {
                        id: true,
                        studentId: true,
                        type: true,
                        active: true,
                        expiresAt: true,
                    },
                });
                await this.audit.record({
                    gymId,
                    userId: actorUserId ?? null,
                    action: 'ACCESS_CREDENTIAL_REVOKED',
                    entity: 'AccessCredential',
                    entityId: credential.id,
                    previous: { active: true },
                    next: { active: false },
                }, tx);
                return { ...revoked, status: 'INACTIVE' };
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (error instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                (error.code === 'P2025' || error.code === 'P2034')) {
                throw new common_1.ConflictException('Credencial alterada por outra operação; atualize e tente novamente');
            }
            throw error;
        }
    }
    async findDevices(gymId, filters = {}) {
        const active = this.parseBooleanFilter(filters.active, 'active');
        return this.prisma.accessDevice.findMany({
            where: {
                gymId,
                ...(active !== undefined ? { active } : {}),
            },
            orderBy: { name: 'asc' },
            take: 200,
            select: {
                id: true,
                name: true,
                type: true,
                protocol: true,
                manufacturer: true,
                model: true,
                firmwareVersion: true,
                certificationStatus: true,
                certificationRef: true,
                active: true,
                lastSyncAt: true,
                tokenRotatedAt: true,
            },
        });
    }
    async createCredential(dto, gymId, actorUserId, transaction, selfService = false) {
        const db = transaction ?? this.prisma;
        const student = await db.student.findFirst({
            where: { id: dto.studentId, gymId },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        const rawToken = (0, crypto_1.randomBytes)(24).toString('hex');
        const tokenHash = this.hash(rawToken);
        const credential = await db.accessCredential.create({
            data: {
                studentId: dto.studentId,
                type: dto.type || 'QR_CODE',
                tokenHash,
                selfService,
                expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
            },
        });
        await this.audit.record({
            gymId,
            userId: actorUserId ?? null,
            action: 'ACCESS_CREDENTIAL_CREATED',
            entity: 'AccessCredential',
            entityId: credential.id,
            next: {
                studentId: dto.studentId,
                type: credential.type,
                active: credential.active,
                expiresAt: credential.expiresAt,
            },
        }, db);
        return {
            credentialId: credential.id,
            qrToken: rawToken,
            type: credential.type,
            active: credential.active,
            aviso: 'Guarde o qrToken: ele vira o QR Code e não será exibido novamente',
        };
    }
    async provisionDeviceToken(deviceId, gymId, actorUserId, allowInactiveEnrollment = false) {
        const rawToken = (0, crypto_1.randomBytes)(32).toString('base64url');
        const tokenRotatedAt = new Date();
        try {
            await this.prisma.$transaction(async (tx) => {
                const device = await tx.accessDevice.findFirst({
                    where: { id: deviceId, gymId, active: !allowInactiveEnrollment },
                    select: { id: true, manufacturer: true },
                });
                if (!device) {
                    throw new common_1.NotFoundException('Dispositivo não encontrado');
                }
                if (!allowInactiveEnrollment && device.manufacturer) {
                    throw new common_1.ForbiddenException('Token de catraca física exige provisionamento protegido pelo proprietário');
                }
                await tx.accessDevice.update({
                    where: { id: device.id, gymId, active: !allowInactiveEnrollment },
                    data: {
                        deviceTokenHash: this.hash(rawToken),
                        tokenRotatedAt,
                    },
                });
                await this.audit.record({
                    gymId,
                    userId: actorUserId ?? null,
                    action: 'ACCESS_DEVICE_TOKEN_ROTATED',
                    entity: 'AccessDevice',
                    entityId: device.id,
                    next: { tokenRotatedAt },
                }, tx);
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (error instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                (error.code === 'P2025' || error.code === 'P2034')) {
                throw new common_1.ConflictException('Dispositivo alterado por outra operação; atualize e tente novamente');
            }
            throw error;
        }
        return {
            deviceId,
            deviceToken: rawToken,
            aviso: 'Guarde o deviceToken: ele não será exibido novamente',
        };
    }
    async scan(params) {
        const now = new Date();
        const device = await this.prisma.accessDevice.findUnique({
            where: { id: params.deviceId },
        });
        if (!device) {
            return { allowed: false, denialReason: 'Dispositivo inválido', eventId: null, student: null };
        }
        if (!device.active) {
            const event = await this.recordEvent({
                gymId: device.gymId,
                deviceId: device.id,
                allowed: false,
                denialReason: 'Dispositivo inativo',
            });
            return { allowed: false, denialReason: 'Dispositivo inativo', eventId: event.id, student: null };
        }
        const suppliedHash = this.hash(params.deviceToken);
        if (!device.deviceTokenHash || !this.hashesEqual(device.deviceTokenHash, suppliedHash)) {
            const event = await this.recordEvent({
                gymId: device.gymId,
                deviceId: device.id,
                allowed: false,
                denialReason: 'Autenticação do dispositivo inválida',
            });
            return { allowed: false, denialReason: 'Autenticação do dispositivo inválida', eventId: event.id, student: null };
        }
        if (!Number.isSafeInteger(params.timestamp) || Math.abs(Date.now() - params.timestamp) > SCAN_MAX_AGE_MS) {
            const event = await this.recordEvent({
                gymId: device.gymId,
                deviceId: device.id,
                allowed: false,
                denialReason: 'Requisição de acesso expirada',
            });
            return { allowed: false, denialReason: 'Requisição de acesso expirada', eventId: event.id, student: null };
        }
        try {
            await this.prisma.accessScanNonce.deleteMany({
                where: { deviceId: device.id, expiresAt: { lt: now } },
            });
            await this.prisma.accessScanNonce.create({
                data: {
                    deviceId: device.id,
                    nonce: params.nonce,
                    expiresAt: new Date(now.getTime() + NONCE_TTL_MS),
                },
            });
        }
        catch (error) {
            if (error instanceof client_1.Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                const event = await this.recordEvent({
                    gymId: device.gymId,
                    deviceId: device.id,
                    allowed: false,
                    denialReason: 'Replay detectado',
                });
                return { allowed: false, denialReason: 'Replay detectado', eventId: event.id, student: null };
            }
            throw error;
        }
        const tokenHash = this.hash(params.qrToken);
        const credential = await this.prisma.accessCredential.findFirst({
            where: { tokenHash },
            include: { student: { include: { user: true } } },
        });
        const credentialBelongsToGym = credential !== null && credential.student.gymId === device.gymId;
        let allowed = true;
        let denialReason = null;
        if (!credential) {
            allowed = false;
            denialReason = 'Credencial inválida';
        }
        else if (!credentialBelongsToGym) {
            allowed = false;
            denialReason = 'Credencial de outra academia';
        }
        else if (!credential.active) {
            allowed = false;
            denialReason = 'Credencial inativa';
        }
        else if (credential.expiresAt && credential.expiresAt < now) {
            allowed = false;
            denialReason = 'Credencial expirada';
        }
        else if (credential.student.status !== 'ACTIVE') {
            allowed = false;
            denialReason = 'Matrícula inativa';
        }
        const safeStudentId = credentialBelongsToGym ? credential.studentId : null;
        const event = await this.recordEvent({
            gymId: device.gymId,
            deviceId: device.id,
            studentId: safeStudentId,
            allowed,
            denialReason,
        });
        return {
            allowed,
            denialReason,
            eventId: event.id,
            student: allowed && credentialBelongsToGym && credential
                ? {
                    id: credential.student.id,
                    name: credential.student.user ? credential.student.user.name : null,
                }
                : null,
        };
    }
};
exports.AccessService = AccessService;
exports.AccessService = AccessService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], AccessService);
//# sourceMappingURL=access.service.js.map