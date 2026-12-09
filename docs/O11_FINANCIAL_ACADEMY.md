# O11 — Financeiro Academia

Status: **CANDIDATE**

Escopo exclusivamente academia → aluno. O Billing IRON (FM Tecnologia → academia) permanece em domínio e superfície separados.

## Autoridade preservada

Todos os endpoints de `/financial` continuam protegidos por:

- `JwtAuthGuard`;
- `RolesGuard`;
- `StepUpGuard`;
- roles `SUPER_ADMIN` / `OWNER`;
- tenant derivado da sessão autenticada.

## Read models adicionados/refinados

### Assinaturas do aluno

`GET /financial/subscriptions`

Filtros:
- `studentId`;
- `status`.

### Cobranças

`GET /financial/charges`

Filtros:
- `studentId`;
- `status`;
- `dueFrom`;
- `dueTo`;
- `overdue`.

`overdue=true` significa cobrança `PENDING` com vencimento anterior ao momento da consulta.

### Histórico financeiro/pagamentos

`GET /financial/transactions`

Filtros:
- aluno;
- conta;
- status;
- tipo;
- período de pagamento.

O read model retorna somente fatos operacionais do financeiro da academia e metadados seguros da conta. Não expõe contratos internos do Billing IRON.

## 09/12/2026 — Complemento A03-05: competência mensal da receita no painel

A candidata corrige GET /dashboard/summary: revenue.thisMonth soma exclusivamente FinancialTransaction de INCOME/PAID do tenant, em centavos, pelo mês civil de Gym.timezone. paidAt é um instante UTC (TIMESTAMP(3)), não o rótulo civil da agenda. A consulta SQL parametrizada resolve fuso e mês no mesmo statement PostgreSQL, usa intervalo local fechado-aberto [primeiro dia, primeiro dia do mês seguinte), incluindo o último milissegundo, e preserva as transições DST e a virada do ano. Limites UTC conservadores reduzem as linhas candidatas; o predicado local é a autoridade. Fuso ausente/inválido e total fora da faixa segura do contrato numérico retornam 503 em vez de um total inventado. Mês vazio válido retorna zero. RBAC e step-up existentes preservados; sem consulta financeira quando includeFinancial=false. Não altera cobranças, pagamentos, receitas históricas, timezone persistido, gráfico diário ou outras métricas. Sem migration/deploy. Testes unitários e B6 HTTP/PostgreSQL com UTC-3, UTC+14, DST e limites de mês; evidência da candidata em [#243](https://github.com/faabio3131/iron-fit-backend/issues/243).

Reteste da #330: S0 #48224418909 falhou somente no cenário Havana (101 vs 304); a [IANA tzdata 2026f](https://www.iana.org/time-zones/releases/2026f), de 27/10/2026, cancelou a transição de novembro de 2026. A fixture passa a usar a transição histórica de 01/11/2020 e testa explicitamente as duas ocorrências de meia-noite, o último milissegundo e a exclusão do mês seguinte; a referência independente Intl e os valores exatos são mantidos. Nenhuma mudança no SQL, RBAC, schema ou dados financeiros. **Evidência interna:** [PR #330](https://github.com/faabio3131/iron-fit-backend/pull/330) integrada na main `2616fb83d5a498e0fd5a29f571b894cac38243a0`, árvore `4769367ff9e2394f55cea809e3c693e6c025a4c5`; CI pré-merge 4/4 SUCCESS (S0 #48225036193), smoke 1106/1106, E2E 10/10, CI pós-merge [S0 #48227118118](https://github.com/faabio3131/iron-fit-backend/actions/runs/48227118118), CI #48227118068, CodeQL #48227118110, Gitleaks #48227118144 SUCCESS (4/4). Sem promoção/deploy; evidência viva na #243.

## 09/12/2026 — Integridade do núcleo Financeiro Academia

O CURRENT gravava FinancialAccount, Subscription e Charge antes de gravar AuditLog, possibilitando persistência parcial quando a auditoria falhava. Os três comandos agora usam a transação Serializable canônica, incluindo as leituras de escopo/relacionamento, a entidade e a auditoria; falha reverte o conjunto. Conflitos Prisma de serialização/unicidade esgotados retornam 409. DTO e serviço exigem valores positivos em centavos dentro de Int PostgreSQL nas assinaturas e cobranças, em conformidade com FinancialWorkspace, que já bloqueia valores não positivos; saldo inicial da conta continua admitindo negativo e zero dentro da faixa Int. Escritas exigem tenant explícito. A baixa não reabre CANCELED/REFUNDED, preserva idempotência dos já pagos, verificação de provider e demais estados elegíveis existentes, compara o status observado na mutação e rejeita data de pagamento inválida. Nenhum pagamento histórico ou política Billing IRON foi alterado.

Regressões dirigidas S7 e B6 HTTP/PostgreSQL verificam valores inválidos, rollback real por falha injetada de auditoria nos três comandos e ausência de lançamento/fato fiscal ao tentar baixar cobrança cancelada. **Evidência interna:** [PR #332](https://github.com/faabio3131/iron-fit-backend/pull/332) integrada na main `ffff2b83ca6c7cdcca917d44a4f7ffb1deda455e`, árvore `6db8d083bc011e11a6be306b1a166d0856267448`; CI pré/pós-merge 4/4 SUCCESS, [S0 pós-merge #48292931087](https://github.com/faabio3131/iron-fit-backend/actions/runs/48292931087), 1112/1112 smoke e 10/10 E2E integrado. Sem migration, promoção ou deploy. Evidência viva na #243.
