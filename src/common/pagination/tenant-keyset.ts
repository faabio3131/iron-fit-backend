import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const MAX_TENANT_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 50;
export type TenantPageRequest = { limit?: string; cursor?: string };
type Position = { id: string; date: Date | null };
export type TenantPage = { limit: number; scope: string; after: Position | null };
export type TenantPageResult<T> = { items: T[]; nextCursor: string | null };

// Cursor is a seek position, not a credential. Scope and every underlying
// read remain tied to the already-authorized tenant and normalized filters.
export function tenantPage(request: TenantPageRequest, scope: unknown[], nullable = false): TenantPage {
  const limit = request.limit === undefined ? DEFAULT_PAGE_SIZE :
    typeof request.limit === 'string' && /^[1-9][0-9]{0,2}$/.test(request.limit) ? Number(request.limit) : 0;
  if (limit < 1 || limit > MAX_TENANT_PAGE_SIZE) throw new BadRequestException('Limite de paginação inválido');
  const scopeKey = createHash('sha256').update(JSON.stringify(scope)).digest('hex');
  if (request.cursor === undefined) return { limit, scope: scopeKey, after: null };
  try {
    if (typeof request.cursor !== 'string' || request.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(request.cursor)) throw new Error();
    const value: unknown = JSON.parse(Buffer.from(request.cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 3 || value[0] !== scopeKey ||
        typeof value[1] !== 'string' || value[1].length < 1 || value[1].length > 128 ||
        (value[2] !== null && typeof value[2] !== 'string')) throw new Error();
    const date = value[2] === null ? null : new Date(value[2]);
    if (date === null ? !nullable : (!Number.isFinite(date.getTime()) || date.toISOString() !== value[2])) throw new Error();
    return { limit, scope: scopeKey, after: { id: value[1], date } };
  } catch {
    throw new BadRequestException('Cursor de paginação inválido');
  }
}

export function pageResult<T extends { id: string }>(
  rows: T[], page: TenantPage, dateOf: (row: T) => Date | null,
): TenantPageResult<T> {
  const items = rows.slice(0, page.limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > page.limit && last
    ? Buffer.from(JSON.stringify([page.scope, last.id, dateOf(last)?.toISOString() ?? null])).toString('base64url')
    : null };
}

// Keep the historical array contract for small consumers. Refuse oversized
// requests explicitly instead of silently omitting students or financial rows.
export function boundedLegacyRows<T>(rows: T[]): T[] {
  if (rows.length > MAX_TENANT_PAGE_SIZE) {
    throw new ConflictException({ code: 'PAGINATION_REQUIRED', message: 'Consulta excede 200 registros. Use paginação com limit e cursor.' });
  }
  return rows;
}
