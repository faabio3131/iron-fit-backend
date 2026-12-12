// Local fixture operations are never authorized by a production runtime flag.
export function disposableIronSandbox(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!['test', 'development'].includes(env.NODE_ENV ?? '') ||
      !['DEV', 'HOMOLOG'].includes(env.IRON_RUNTIME_ENV ?? '')) return false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      ['/iron_ci', '/iron_owner_ci', '/iron_demo'].includes(url.pathname) &&
      (!url.search || url.search === '?schema=public') && !url.hash;
  } catch { return false; }
}
export function legacyIronSubscriptionMutationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SAAS_BILLING_SANDBOX_ENABLED === 'true' && disposableIronSandbox(env);
}
export function requireDemoSeedCredentials(env: NodeJS.ProcessEnv = process.env) {
  if (env.IRON_ALLOW_DEMO_SEED !== 'true' || !disposableIronSandbox(env)) {
    throw new Error('Demo seed requires an explicitly authorized disposable local database');
  }
  const admin = env.IRON_DEMO_ADMIN_PASSWORD;
  const student = env.IRON_DEMO_STUDENT_PASSWORD;
  if (!admin || !student || admin.length < 16 || student.length < 16 ||
      Buffer.byteLength(admin, 'utf8') > 72 || Buffer.byteLength(student, 'utf8') > 72 || admin === student) {
    throw new Error('Demo seed requires distinct explicit fixture passwords of 16 to 72 bytes');
  }
  return { admin, student };
}

/** Certification fixtures require an explicitly authorized isolated CI database. */
export function assertDisposableCertificationDatabase(flag: string, env: NodeJS.ProcessEnv = process.env): void {
  if (env[flag] !== 'true' || env.NODE_ENV !== 'test' || !disposableIronSandbox(env)) {
    throw new Error('Explicit isolated CI database authorization required');
  }
  if (!['/iron_ci', '/iron_owner_ci'].includes(new URL(env.DATABASE_URL ?? '').pathname)) {
    throw new Error('Certification fixtures require a disposable CI database');
  }
}
