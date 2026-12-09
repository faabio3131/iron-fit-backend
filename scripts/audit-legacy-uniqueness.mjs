import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Aggregate-only inventory; no identifiers, emails or other personal data leave PostgreSQL.
// The same read statement is used by the CLI and the disposable PostgreSQL regression.
export async function readLegacyUniqueness(tx) {
  return tx.$queryRaw`
    WITH categories(kind) AS (VALUES
      ('identity_email'), ('student_identity'), ('role_assignment'),
      ('team_ambiguity'), ('active_booking')
    ), collisions(kind, n) AS (
      SELECT 'identity_email', COUNT(*) FROM "User"
        GROUP BY LOWER(BTRIM(email)) HAVING COUNT(*) > 1
      UNION ALL
      SELECT 'student_identity', COUNT(*) FROM "Student"
        WHERE "userId" IS NOT NULL GROUP BY "gymId", "userId" HAVING COUNT(*) > 1
      UNION ALL
      SELECT 'role_assignment', COUNT(*) FROM "UserRole"
        GROUP BY "userId", "gymId", "roleId" HAVING COUNT(*) > 1
      UNION ALL
      SELECT 'team_ambiguity', COUNT(*) FROM "UserRole" ur
        JOIN "Role" r ON r.id = ur."roleId"
        WHERE ur."gymId" IS NOT NULL AND r.name IN ('OWNER','MANAGER','RECEPTION','TRAINER')
        GROUP BY ur."userId", ur."gymId" HAVING COUNT(*) > 1
      UNION ALL
      SELECT 'active_booking', COUNT(*) FROM "StudentSchedule"
        WHERE status IN ('SCHEDULED','CHECKED_IN')
        GROUP BY "studentId", "slotId", CAST(date AS date) HAVING COUNT(*) > 1
    )
    SELECT categories.kind AS "kind", COUNT(collisions.n)::text AS "groups",
      COALESCE(SUM(collisions.n - 1), 0)::text AS "extraRows"
    FROM categories LEFT JOIN collisions USING (kind)
    GROUP BY categories.kind ORDER BY categories.kind
  `;
}

export async function auditLegacyUniqueness(prisma) {
  const counts = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return readLegacyUniqueness(tx);
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
  return {
    classification: counts.some(row => row.groups !== '0') ? 'COLLISIONS_OR_AMBIGUITIES_FOUND' : 'NO_COLLISIONS_DETECTED_IN_SNAPSHOT',
    counts,
    readOnly: true,
    note: 'Aggregate snapshot only; team_ambiguity can overlap role_assignment. No data or schema changed.',
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const result = await auditLegacyUniqueness(prisma);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } catch {
    // Never log database URLs, SQL parameters or underlying driver diagnostics.
    process.stderr.write('LEGACY_UNIQUENESS_INVENTORY_FAILED\n');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
