# Política de Segurança

## Versões suportadas

| Versão | Suporte |
| ------ | ------- |
| main (pré-release) | Correções de segurança aplicadas diretamente |

## Relatando vulnerabilidades

Use a aba **Security -> Report a vulnerability** do repositório (private vulnerability reporting do GitHub). Não abra issue pública com detalhes exploráveis.

Inclua: componente afetado, versão/commit, passos de reprodução e impacto estimado. Resposta esperada: confirmação em até 5 dias úteis e correção priorizada conforme severidade.

## Checklist de deploy seguro (produção)

- [ ] `NODE_ENV=production`, `IRON_RUNTIME_ENV=PROD` e `IRON_BUILD_SHA` definidos
- [ ] `JWT_SECRET` e `OBSERVABILITY_METRICS_TOKEN` com pelo menos 32 caracteres
- [ ] `MFA_ENCRYPTION_KEY` e `AUTH_ACTION_TOKEN_ENCRYPTION_KEY` com exatamente 32 bytes
- [ ] `INTEGRATION_SECRET_VAULT_BACKEND=OCI` ou `LOCAL_ENCRYPTED`
- [ ] `CORS_ORIGINS` e `WEB_APP_URL` com HTTPS
- [ ] `TRUST_PROXY_HOPS` definido conforme a topologia do proxy reverso
- [ ] Segredos injetados via secret manager (nunca no repositório)
- [ ] `npm audit --audit-level=high` sem falhas no CI
- [ ] Secret scanning do GitHub habilitado em Settings -> Code security (passo manual do owner)
