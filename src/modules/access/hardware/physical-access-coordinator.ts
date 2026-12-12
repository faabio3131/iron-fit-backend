import { accessMembershipDenial } from '../access-membership';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AccessService } from '../access.service';
import {
  AccessManufacturer,
  PhysicalAccessDriverRegistry,
  PhysicalAccessDriver,
  PhysicalDirection,
  PhysicalPassageEvent,
} from './physical-access-driver';
import { nextPhysicalAccessState } from './physical-access-lifecycle';

const MANUFACTURERS: ReadonlyArray<AccessManufacturer> = ['CONTROL_ID', 'TOPDATA', 'HENRY', 'DIMEP'];

@Injectable()
export class PhysicalAccessCoordinator {
  constructor(
    private readonly prisma: PrismaService,
    private readonly canonicalAccess: AccessService,
    private readonly drivers: PhysicalAccessDriverRegistry,
  ) {}

  /**
   * Canonical device authentication, nonce, membership, hardware eligibility,
   * decision, audit and physical attempt are one transaction. No vendor I/O
   * occurs during the database decision.
   */
  async decide(input: {
    qrToken: string;
    deviceId: string;
    deviceToken: string;
    nonce: string;
    timestamp: number;
    direction: PhysicalDirection;
  }) {
    if (input.direction !== 'ENTRY' && input.direction !== 'EXIT') {
      throw new Error('Sentido de acesso inválido');
    }
    const decision = await this.canonicalAccess.scan(input, {
      direction: input.direction,
      validate: (device) => {
        if (!MANUFACTURERS.includes(device.manufacturer as AccessManufacturer))
          return 'Controlador físico não configurado';
        if (device.certificationStatus !== 'PRODUCTION_HOMOLOGATED' ||
            !device.certificationRef || !device.model || !device.firmwareVersion)
          return 'Modelo de catraca não homologado';
        const manufacturer = device.manufacturer as AccessManufacturer;
        // Native SDKs remain at the authenticated local gateway. Only the online
        // CONTROL_ID driver is resolved inside the cloud decision.
        if (manufacturer === 'CONTROL_ID') {
          try {
            if (!this.drivers.resolve(manufacturer).supportsDevice({
              deviceId: device.id, gymId: device.gymId, manufacturer,
              model: device.model, protocolVersion: device.firmwareVersion,
            })) return 'Firmware de catraca não homologado';
          } catch { return 'Driver de catraca não homologado ou indisponível'; }
        }
        return null;
      },
    });
    if (!decision.allowed || !('physicalAttempt' in decision) || !decision.physicalAttempt) {
      return { allowed: false, denialReason: decision.denialReason, authorizationId: null };
    }
    return { allowed: true, ...decision.physicalAttempt };
  }

  /**
   * An authorized decision can trigger an official vendor connector once.
   * Drivers MUST implement command idempotency keyed by authorizationId:
   * a lost ACK may not cause two physical releases.
   */
  async release(authorizationId: string): Promise<boolean> {
    const now = new Date();
    const attempt = await this.prisma.physicalAccessAttempt.findUnique({
      where: { authorizationId },
    });
    if (!attempt || attempt.state !== 'AUTHORIZED' || attempt.expiresAt <= now) return false;

    const device = await this.prisma.accessDevice.findFirst({
      where: { id: attempt.deviceId, gymId: attempt.gymId, active: true },
      select: { id: true, gymId: true, manufacturer: true, model: true, firmwareVersion: true,
        certificationStatus: true, certificationRef: true },
    });
    if (!device || device.manufacturer !== attempt.manufacturer ||
        device.certificationStatus !== 'PRODUCTION_HOMOLOGATED' || !device.certificationRef ||
        !device.model || !device.firmwareVersion) return false;
    if (!attempt.studentId || await accessMembershipDenial(this.prisma, attempt.gymId, attempt.studentId)) return false;

    const manufacturer = attempt.manufacturer as AccessManufacturer;
    let driver: PhysicalAccessDriver;
    try {
      driver = this.drivers.resolve(manufacturer);
      if (!driver.supportsDevice({deviceId:device.id,gymId:device.gymId,manufacturer,
        model:device.model,protocolVersion:device.firmwareVersion})) return false;
    } catch {
      // No reservation or physical command when the connector disappeared
      // after authorization or its eligibility check is unavailable.
      return false;
    }
    // Reserve once in PostgreSQL BEFORE any external command. A lost ACK is
    // uncertain, never an invitation to send a second unlock command.
    const reserved = await this.prisma.physicalAccessAttempt.updateMany({
      where: { id: attempt.id, gymId: attempt.gymId, state: 'AUTHORIZED', expiresAt: { gt: new Date() } },
      data: { state: nextPhysicalAccessState('AUTHORIZED', 'RESERVE_RELEASE') },
    });
    if (reserved.count !== 1) return false;
    try {
      const receipt = await driver.release({
        deviceId: device.id,
        gymId: device.gymId,
        manufacturer,
        model: device.model || '',
        protocolVersion: device.firmwareVersion ?? undefined,
      }, {
        deviceId: attempt.deviceId,
        authorizationId,
        direction: attempt.direction as PhysicalDirection,
        expiresAt: attempt.expiresAt,
      });
      if (!receipt.accepted || receipt.authorizationId !== authorizationId) {
        throw new Error('ACK físico inválido');
      }
      const updated = await this.prisma.physicalAccessAttempt.updateMany({
        where: { id: attempt.id, gymId: attempt.gymId, state: 'RELEASE_IN_FLIGHT' },
        data: { state: nextPhysicalAccessState('RELEASE_IN_FLIGHT', 'ACK_RELEASE') },
      });
      return updated.count === 1;
    } catch {
      await this.prisma.physicalAccessAttempt.updateMany({
        where: { id: attempt.id, gymId: attempt.gymId, state: 'RELEASE_IN_FLIGHT' },
        data: { state: nextPhysicalAccessState('RELEASE_IN_FLIGHT', 'UNKNOWN_RELEASE') },
      });
      return false;
    }
  }

  /**
   * Accept passage only after vendor-origin authentication and compare-and-
   * swap. A release ACK is not physical presence. Unknown transport is denied.
   */
  async confirmPassage(event: PhysicalPassageEvent): Promise<boolean> {
    if (event.outcome !== 'CONFIRMED') return false;
    const attempt = await this.prisma.physicalAccessAttempt.findUnique({
      where: { authorizationId: event.authorizationId },
    });
    if (!attempt || attempt.state !== 'COMMAND_ACCEPTED' || attempt.deviceId !== event.deviceId) return false;
    if (attempt.expiresAt < new Date() || event.occurredAt > attempt.expiresAt || event.occurredAt < attempt.createdAt) return false;

    const device = await this.prisma.accessDevice.findFirst({
      where: { id: attempt.deviceId, gymId: attempt.gymId, active: true },
      select: { id: true, gymId: true, manufacturer: true, model: true, firmwareVersion: true },
    });
    if (!device || device.manufacturer !== attempt.manufacturer) return false;
    const manufacturer = attempt.manufacturer as AccessManufacturer;
    try {
      const verified = await this.drivers.resolve(manufacturer).verifyPassage({
        deviceId: device.id,
        gymId: device.gymId,
        manufacturer,
        model: device.model || '',
        protocolVersion: device.firmwareVersion ?? undefined,
      }, event);
      if (!verified) return false;
    } catch {
      return false;
    }

    const result = await this.prisma.physicalAccessAttempt.updateMany({
      where: { id: attempt.id, gymId: attempt.gymId, state: 'COMMAND_ACCEPTED' },
      data: {
        state: nextPhysicalAccessState('COMMAND_ACCEPTED', 'CONFIRM_PASSAGE'),
        vendorEventId: event.vendorEventId,
      },
    });
    return result.count === 1;
  }
}
