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
exports.EquipmentsService = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../prisma/prisma.service");
const audit_service_1 = require("../../common/audit/audit.service");
const equipment_exercise_mapping_1 = require("../../common/equipment/equipment-exercise-mapping");
const tenant_product_entitlements_service_1 = require("../product-entitlements/tenant-product-entitlements.service");
const review_equipment_catalog_candidate_dto_1 = require("./dto/review-equipment-catalog-candidate.dto");
let EquipmentsService = class EquipmentsService {
    prisma;
    audit;
    entitlements;
    constructor(prisma, audit, entitlements) {
        this.prisma = prisma;
        this.audit = audit;
        this.entitlements = entitlements;
    }
    async updateOperationalStatus(id, gymId, userId, status) {
        if (!['OPERATIONAL', 'MAINTENANCE', 'OUT_OF_SERVICE'].includes(status)) {
            throw new common_1.BadRequestException('Estado operacional inválido');
        }
        await this.ensureActiveGym(gymId);
        const entitlement = await this.entitlements.resolveFeature(gymId, 'equipment.inventory');
        if (entitlement.kind !== 'FEATURE' || entitlement.value !== true) {
            throw new common_1.ForbiddenException('Inventário de equipamentos indisponível para esta academia');
        }
        return this.prisma.$transaction(async (tx) => {
            const equipment = await tx.equipment.findFirst({ where: { id, gymId } });
            if (!equipment)
                throw new common_1.NotFoundException('Equipamento não encontrado');
            if (equipment.operationalStatus === status)
                return equipment;
            const changedAt = new Date();
            const changed = await tx.equipment.updateMany({
                where: { id, gymId, operationalStatus: equipment.operationalStatus, operationalStatusChangedAt: equipment.operationalStatusChangedAt },
                data: { operationalStatus: status, operationalStatusChangedAt: changedAt },
            });
            if (changed.count !== 1)
                throw new common_1.ConflictException('Estado do equipamento foi alterado; atualize e tente novamente');
            await this.audit.record({ gymId, userId, action: 'EQUIPMENT_OPERATIONAL_STATUS_CHANGED', entity: 'Equipment', entityId: id, previous: { status: equipment.operationalStatus }, next: { status } }, tx);
            return tx.equipment.findFirstOrThrow({ where: { id, gymId } });
        });
    }
    async ensureActiveGym(gymId) {
        const gym = await this.prisma.gym.findFirst({
            where: { id: gymId, active: true },
            select: { id: true },
        });
        if (!gym) {
            throw new common_1.NotFoundException('Academia não encontrada');
        }
    }
    normalizeCandidateValue(value) {
        return (value ?? '')
            .trim()
            .replace(/\s+/g, ' ')
            .toLocaleLowerCase('pt-BR');
    }
    slugifyCatalogName(value) {
        return value
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '');
    }
    candidateFingerprint(dto) {
        const aliases = (dto.aliases ?? [])
            .map((alias) => this.normalizeCandidateValue(alias))
            .filter(Boolean)
            .sort();
        const canonical = JSON.stringify({
            proposedName: this.normalizeCandidateValue(dto.proposedName),
            proposedCategory: dto.proposedCategory ?? null,
            manufacturerName: this.normalizeCandidateValue(dto.manufacturerName),
            modelName: this.normalizeCandidateValue(dto.modelName),
            aliases,
        });
        return (0, crypto_1.createHash)('sha256').update(canonical).digest('hex');
    }
    isUniqueConflict(error) {
        return error instanceof client_1.Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
    }
    async create(dto, gymId) {
        await this.ensureActiveGym(gymId);
        void dto;
        throw new common_1.BadRequestException('Cadastro manual de novos equipamentos encerrado; use o catalogo mestre ou envie um candidato para revisão');
    }
    async findCatalog(query, gymId) {
        await this.ensureActiveGym(gymId);
        const [catalog, inventory] = await Promise.all([
            this.prisma.equipmentCatalogItem.findMany({
                where: {
                    active: true,
                    ...(query.category ? { category: query.category } : {}),
                },
                orderBy: [{ category: 'asc' }, { name: 'asc' }],
                take: 500,
            }),
            this.prisma.equipment.findMany({
                where: { gymId, catalogItemId: { not: null } },
                select: { id: true, catalogItemId: true, active: true },
            }),
        ]);
        const inventoryByCatalogId = new Map(inventory
            .filter((item) => item.catalogItemId)
            .map((item) => [item.catalogItemId, item]));
        const search = query.search?.trim().toLocaleLowerCase('pt-BR');
        const limit = query.limit ?? 250;
        return catalog
            .filter((item) => {
            if (!search)
                return true;
            const aliases = Array.isArray(item.aliases)
                ? item.aliases.filter((alias) => typeof alias === 'string')
                : [];
            return [item.name, item.slug, ...aliases]
                .some((value) => value.toLocaleLowerCase('pt-BR').includes(search));
        })
            .slice(0, limit)
            .map((item) => {
            const inventoryItem = inventoryByCatalogId.get(item.id);
            return {
                ...item,
                selected: inventoryItem?.active === true,
                inventoryId: inventoryItem?.id ?? null,
            };
        });
    }
    async findCompatibleForExercise(exerciseId, gymId) {
        await this.ensureActiveGym(gymId);
        const exercise = await this.prisma.exercise.findUnique({
            where: { id: exerciseId },
            select: { id: true, name: true },
        });
        if (!exercise) {
            throw new common_1.NotFoundException('Exercício não encontrado');
        }
        const inventory = await this.prisma.equipment.findMany({
            where: {
                gymId,
                active: true,
                operationalStatus: 'OPERATIONAL',
                catalogItemId: { not: null },
            },
            include: { catalogItem: true },
            orderBy: { name: 'asc' },
        });
        return inventory
            .flatMap((item) => {
            const mapping = (0, equipment_exercise_mapping_1.findEquipmentExerciseMapping)(item.catalogItem?.metadata, exercise.id, exercise.name);
            return mapping
                ? [{
                        ...item,
                        compatibility: mapping.compatibility,
                        mappingPriority: mapping.priority,
                        mappingVersion: mapping.sourceVersion,
                    }]
                : [];
        })
            .sort((left, right) => left.mappingPriority - right.mappingPriority || left.name.localeCompare(right.name));
    }
    async submitCatalogCandidate(dto, gymId, actorUserId) {
        await this.ensureActiveGym(gymId);
        const proposedName = dto.proposedName.trim().replace(/\s+/g, ' ');
        const proposedSlug = this.slugifyCatalogName(proposedName);
        if (!proposedSlug) {
            throw new common_1.BadRequestException('Nome de equipamento candidato inválido');
        }
        const fingerprint = this.candidateFingerprint(dto);
        try {
            return await this.prisma.$transaction(async (tx) => {
                const existingCatalog = await tx.equipmentCatalogItem.findFirst({
                    where: {
                        active: true,
                        OR: [
                            { slug: proposedSlug },
                            { name: { equals: proposedName, mode: 'insensitive' } },
                        ],
                    },
                    select: { id: true, slug: true, name: true },
                });
                if (existingCatalog) {
                    throw new common_1.BadRequestException('Equipamento já existe no catalogo mestre; use a seleção de inventário');
                }
                const existingCandidate = await tx.equipmentCatalogCandidate.findUnique({
                    where: { gymId_fingerprint: { gymId, fingerprint } },
                });
                if (existingCandidate) {
                    return existingCandidate;
                }
                const candidate = await tx.equipmentCatalogCandidate.create({
                    data: {
                        gymId,
                        submittedByUserId: actorUserId ?? null,
                        fingerprint,
                        proposedName,
                        proposedCategory: dto.proposedCategory,
                        manufacturerName: dto.manufacturerName?.trim() || null,
                        modelName: dto.modelName?.trim() || null,
                        aliases: dto.aliases?.map((alias) => alias.trim()).filter(Boolean),
                        evidenceUrl: dto.evidenceUrl?.trim() || null,
                        notes: dto.notes?.trim() || null,
                    },
                });
                await this.audit.record({
                    gymId,
                    userId: actorUserId ?? null,
                    action: 'EQUIPMENT_CATALOG_CANDIDATE_SUBMITTED',
                    entity: 'EquipmentCatalogCandidate',
                    entityId: candidate.id,
                    next: {
                        status: candidate.status,
                        proposedName: candidate.proposedName,
                        proposedCategory: candidate.proposedCategory,
                        manufacturerName: candidate.manufacturerName,
                        modelName: candidate.modelName,
                    },
                }, tx);
                return candidate;
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (this.isUniqueConflict(error)) {
                const existing = await this.prisma.equipmentCatalogCandidate.findUnique({
                    where: { gymId_fingerprint: { gymId, fingerprint } },
                });
                if (existing)
                    return existing;
            }
            throw error;
        }
    }
    async findCatalogCandidates(query, gymId) {
        await this.ensureActiveGym(gymId);
        return this.prisma.equipmentCatalogCandidate.findMany({
            where: {
                gymId,
                ...(query.status ? { status: query.status } : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: query.limit ?? 100,
        });
    }
    async findGovernanceCatalogCandidates(query) {
        return this.prisma.equipmentCatalogCandidate.findMany({
            where: {
                ...(query.status ? { status: query.status } : {}),
                ...(query.gymId ? { gymId: query.gymId } : {}),
            },
            orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
            take: query.limit ?? 200,
        });
    }
    async reviewCatalogCandidate(candidateId, dto, actorUserId) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                const candidate = await tx.equipmentCatalogCandidate.findUnique({
                    where: { id: candidateId },
                });
                if (!candidate) {
                    throw new common_1.NotFoundException('Candidato de equipamento não encontrado');
                }
                if (candidate.status !== 'PENDING') {
                    const catalogItem = candidate.resolvedCatalogItemId
                        ? await tx.equipmentCatalogItem.findUnique({
                            where: { id: candidate.resolvedCatalogItemId },
                        })
                        : null;
                    return { candidate, catalogItem, idempotent: true };
                }
                const reviewedAt = new Date();
                let resolvedCatalogItemId = null;
                let catalogItem = null;
                let nextStatus;
                if (dto.decision === review_equipment_catalog_candidate_dto_1.EquipmentCatalogCandidateDecision.MERGE) {
                    if (!dto.catalogItemId) {
                        throw new common_1.BadRequestException('MERGE exige catalogItemId existente');
                    }
                    catalogItem = await tx.equipmentCatalogItem.findFirst({
                        where: { id: dto.catalogItemId, active: true },
                    });
                    if (!catalogItem) {
                        throw new common_1.NotFoundException('Item canonico para merge não encontrado');
                    }
                    resolvedCatalogItemId = catalogItem.id;
                    nextStatus = 'MERGED';
                }
                else if (dto.decision === review_equipment_catalog_candidate_dto_1.EquipmentCatalogCandidateDecision.APPROVE) {
                    const canonicalName = (dto.canonicalName ?? candidate.proposedName)
                        .trim()
                        .replace(/\s+/g, ' ');
                    const canonicalSlug = dto.canonicalSlug ?? this.slugifyCatalogName(canonicalName);
                    const canonicalCategory = dto.canonicalCategory ?? candidate.proposedCategory;
                    if (!canonicalSlug || !canonicalCategory) {
                        throw new common_1.BadRequestException('APPROVE exige nome/slug válido e categoria canonica definida');
                    }
                    const duplicate = await tx.equipmentCatalogItem.findFirst({
                        where: {
                            OR: [
                                { slug: canonicalSlug },
                                { name: { equals: canonicalName, mode: 'insensitive' } },
                            ],
                        },
                        select: { id: true },
                    });
                    if (duplicate) {
                        throw new common_1.BadRequestException('Item canonico equivalente já existe; use decisão MERGE');
                    }
                    catalogItem = await tx.equipmentCatalogItem.create({
                        data: {
                            slug: canonicalSlug,
                            name: canonicalName,
                            category: canonicalCategory,
                            aliases: candidate.aliases,
                            metadata: {
                                catalogGovernance: {
                                    source: 'EQ5_CANDIDATE_APPROVAL',
                                    candidateId: candidate.id,
                                    reviewedAt: reviewedAt.toISOString(),
                                },
                            },
                            active: true,
                        },
                    });
                    resolvedCatalogItemId = catalogItem.id;
                    nextStatus = 'APPROVED';
                    await this.audit.record({
                        gymId: candidate.gymId,
                        userId: actorUserId ?? null,
                        action: 'EQUIPMENT_CATALOG_ITEM_CREATED_FROM_CANDIDATE',
                        entity: 'EquipmentCatalogItem',
                        entityId: catalogItem.id,
                        next: {
                            slug: catalogItem.slug,
                            name: catalogItem.name,
                            category: catalogItem.category,
                            sourceCandidateId: candidate.id,
                        },
                    }, tx);
                }
                else {
                    if (!dto.reviewNotes?.trim()) {
                        throw new common_1.BadRequestException('REJECT exige justificativa de revisão');
                    }
                    nextStatus = 'REJECTED';
                }
                const updated = await tx.equipmentCatalogCandidate.update({
                    where: { id: candidate.id },
                    data: {
                        status: nextStatus,
                        resolvedCatalogItemId,
                        reviewNotes: dto.reviewNotes?.trim() || null,
                        reviewedByUserId: actorUserId ?? null,
                        reviewedAt,
                    },
                });
                await this.audit.record({
                    gymId: candidate.gymId,
                    userId: actorUserId ?? null,
                    action: `EQUIPMENT_CATALOG_CANDIDATE_${nextStatus}`,
                    entity: 'EquipmentCatalogCandidate',
                    entityId: candidate.id,
                    previous: {
                        status: candidate.status,
                        resolvedCatalogItemId: candidate.resolvedCatalogItemId,
                    },
                    next: {
                        status: updated.status,
                        resolvedCatalogItemId: updated.resolvedCatalogItemId,
                        reviewedAt: updated.reviewedAt,
                    },
                }, tx);
                return { candidate: updated, catalogItem, idempotent: false };
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (this.isUniqueConflict(error)) {
                throw new common_1.BadRequestException('Conflito de identidade canonica; revise o candidato e use MERGE quando o item já existir');
            }
            throw error;
        }
    }
    async selectCatalog(dto, gymId, actorUserId) {
        await this.ensureActiveGym(gymId);
        const catalogItemIds = [...new Set(dto.catalogItemIds)];
        const catalogItems = await this.prisma.equipmentCatalogItem.findMany({
            where: {
                id: { in: catalogItemIds },
                active: true,
            },
            orderBy: { name: 'asc' },
        });
        if (catalogItems.length !== catalogItemIds.length) {
            throw new common_1.BadRequestException('Um ou mais equipamentos do catalogo são inválidos ou inativos');
        }
        return this.prisma.$transaction(async (tx) => {
            const previous = await tx.equipment.findMany({
                where: { gymId, catalogItemId: { in: catalogItemIds } },
                select: { id: true, catalogItemId: true, active: true },
            });
            const selected = [];
            for (const item of catalogItems) {
                const equipment = await tx.equipment.upsert({
                    where: {
                        gymId_catalogItemId: {
                            gymId,
                            catalogItemId: item.id,
                        },
                    },
                    update: {
                        active: true,
                        name: item.name,
                        standardName: item.name,
                        type: item.category,
                        primaryMuscle: item.primaryMuscle,
                    },
                    create: {
                        gymId,
                        catalogItemId: item.id,
                        name: item.name,
                        standardName: item.name,
                        type: item.category,
                        primaryMuscle: item.primaryMuscle,
                        active: true,
                    },
                    include: { catalogItem: true },
                });
                selected.push(equipment);
            }
            await this.audit.record({
                gymId,
                userId: actorUserId ?? null,
                action: 'GYM_EQUIPMENT_CATALOG_SELECTED',
                entity: 'Equipment',
                entityId: gymId,
                previous,
                next: selected.map((item) => ({
                    id: item.id,
                    catalogItemId: item.catalogItemId,
                    active: item.active,
                })),
            }, tx);
            return selected;
        }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
    }
    async deselectCatalog(catalogItemId, gymId, actorUserId) {
        await this.ensureActiveGym(gymId);
        try {
            return await this.prisma.$transaction(async (tx) => {
                const existing = await tx.equipment.findFirst({
                    where: { gymId, catalogItemId },
                    include: { catalogItem: true },
                });
                if (!existing) {
                    throw new common_1.NotFoundException('Equipamento do catalogo não selecionado por esta academia');
                }
                if (!existing.active) {
                    return existing;
                }
                const updated = await tx.equipment.update({
                    where: { id: existing.id, gymId, catalogItemId, active: true },
                    data: { active: false },
                    include: { catalogItem: true },
                });
                await this.audit.record({
                    gymId,
                    userId: actorUserId ?? null,
                    action: 'GYM_EQUIPMENT_CATALOG_DESELECTED',
                    entity: 'Equipment',
                    entityId: updated.id,
                    previous: { catalogItemId, active: true },
                    next: { catalogItemId, active: false },
                }, tx);
                return updated;
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (error instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                (error.code === 'P2025' || error.code === 'P2034')) {
                throw new common_1.BadRequestException('Inventário alterado por outra operação; atualize e tente novamente');
            }
            throw error;
        }
    }
    async findAll(gymId) {
        return this.prisma.equipment.findMany({
            where: {
                gymId,
                active: true,
            },
            include: { catalogItem: true },
            orderBy: { name: 'asc' },
        });
    }
    async findOne(id, gymId) {
        const equipment = await this.prisma.equipment.findFirst({
            where: { id, gymId },
            include: { catalogItem: true },
        });
        if (!equipment) {
            throw new common_1.NotFoundException('Equipamento não encontrado');
        }
        return equipment;
    }
};
exports.EquipmentsService = EquipmentsService;
exports.EquipmentsService = EquipmentsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        tenant_product_entitlements_service_1.TenantProductEntitlementsService])
], EquipmentsService);
//# sourceMappingURL=equipments.service.js.map