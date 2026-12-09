# O10 — Access Center

Status: **IMPLEMENTED — delta de emissão de credenciais #327 integrado e validado internamente na CI.** Homologação física permanece separada.

O domínio de acesso já possuía:
- emissão one-time de credencial;
- decisão física server-side;
- autenticação de dispositivo;
- nonce/replay protection;
- auditoria;
- eventos tenant-scoped;
- rotação one-time de token de dispositivo.

O10 adiciona somente as superfícies canônicas necessárias ao produto comercial:

- `GET /access/credentials` — credenciais do tenant sem hashes/tokens;
- `PATCH /access/credentials/:id/revoke` — revogação tenant-safe e auditada;
- `GET /access/devices` — metadados seguros dos dispositivos configurados;
- `GET /access/events` — timeline enriquecida com aluno/dispositivo e filtros.

Filtros de eventos:
- aluno;
- dispositivo;
- permitido/negado;
- intervalo de datas.

RBAC:
- credenciais/eventos: SUPER_ADMIN, OWNER, MANAGER, RECEPTION;
- dispositivos/rotação de token: SUPER_ADMIN, OWNER, MANAGER.

Nenhum token, hash de credencial, hash biométrico ou hash de dispositivo é exposto pelos read models.

## 08/12/2026 — A03-08: emissão de credenciais auditada

A emissão administrativa em POST /access/credentials valida tipo pelo enum canônico AccessType (QR_CODE, BIOMETRIC, FACIAL, TAG, MANUAL), também na fronteira do serviço. O default QR_CODE é preservado. Credencial, leitura de aluno no tenant e AuditLog usam a mesma transação Serializable. Quando chamado pelo terminal self-service, o serviço reutiliza a transação do chamador. Falha de auditoria reverte a criação; conflitos de serialização retornam 409 no caminho autônomo. Expiração auditada em ISO, token bruto somente na resposta existente e hash no banco. Não altera o protocolo de acesso, capacidade de hardware ou homologação física. **Evidência interna:** [PR #327](https://github.com/faabio3131/iron-fit-backend/pull/327) integrada na main `2980102e618e489ed2bef6f2f56897af14c18315`; [S0 pós-merge #48215318020](https://github.com/faabio3131/iron-fit-backend/actions/runs/48215318020) SUCCESS e CI/CodeQL/Gitleaks SUCCESS (4/4). Sem promoção a production.
