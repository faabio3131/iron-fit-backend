# gym-saas-backend
Backend do SaaS de Academias — NestJS + PostgreSQL

## Segurança

Controles ativos: autenticação com MFA TOTP e step-up, sessões com refresh token opaco rotacionado e detecção de replay, rate limiting por IP/email persistido em banco, autorização RBAC multi-tenant resolvida por requisição, segredos apenas via vault de integrações (OCI ou local cifrado em produção), CORS/HTTPS fail-closed em produção e auditoria de eventos sensíveis.

Configurações obrigatórias em produção (boot fail-closed):

- `NODE_ENV=production` com `IRON_RUNTIME_ENV=HOMOLOG|PROD` e `IRON_BUILD_SHA` válido
- `JWT_SECRET` (>= 32 caracteres) e `OBSERVABILITY_METRICS_TOKEN` (>= 32 caracteres)
- `MFA_ENCRYPTION_KEY` e `AUTH_ACTION_TOKEN_ENCRYPTION_KEY` (exatamente 32 bytes)
- `INTEGRATION_SECRET_VAULT_BACKEND=OCI|LOCAL_ENCRYPTED`
- `CORS_ORIGINS` e `WEB_APP_URL` com HTTPS
- `TRUST_PROXY_HOPS` definido conforme a topologia do proxy reverso

Auditoria de dependências: `npm audit --audit-level=high` como gate no CI, com job semanal que abre issue quando há vulnerabilidades HIGH/CRITICAL.

Relato de vulnerabilidades: veja [SECURITY.md](SECURITY.md).
