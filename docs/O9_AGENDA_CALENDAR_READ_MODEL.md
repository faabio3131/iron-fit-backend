# O9 — Agenda Premium — API Read Model

Status: **IMPLEMENTED — deltas A03-03/A03-06 integrados e validados internamente na CI.** Homologação externa e produção não inferidas; unicidade parcial adicional condicionada a inventário de legado.

O CURRENT de Agenda possuía:
- horários recorrentes por tenant em `GET /schedule-slots`;
- agendamentos por aluno em `GET /students/:studentId/schedules`;
- criação de agendamento e check-in governados.

Para a superfície semanal da Agenda, consultar aluno por aluno no frontend criaria N+1 e faria a UI montar uma segunda projeção operacional. O domínio canônico agora expõe `GET /schedules` como read model tenant-safe.

Filtros opcionais:
- `from`;
- `to`;
- `status`;
- `studentId`.

A consulta:
- deriva o tenant da sessão/escopo canônico;
- restringe simultaneamente `Student` e `ScheduleSlot` ao mesmo gym;
- inclui aluno e slot para renderização;
- limita a 500 registros;
- não altera autoridade de escrita.

RBAC preservado:
- leitura: SUPER_ADMIN, OWNER, MANAGER, RECEPTION, TRAINER;
- criar agendamento/check-in: SUPER_ADMIN, OWNER, MANAGER, RECEPTION;
- criar horário: SUPER_ADMIN, OWNER, MANAGER.

## 08/12/2026 — Invariantes de escrita por ocorrência civil (A03-03 / IF-P1-01)

A data de `POST /schedules` identifica o dia civil do horário recorrente, não o instante do pedido. Aceita `AAAA-MM-DD` ou timestamp ISO UTC explícito (Z ou +00:00), com dia real e hora válida; rejeita offsets não UTC e valores ambíguos. Persiste novas reservas em 00:00:00.000Z como representação do dia, independentemente do horário da requisição. O horário real da aula permanece em `ScheduleSlot.startTime/endTime`.

- Valida dia da semana usando a mesma data canônica que será persistida.
- Duplicidade por aluno/slot/dia e capacidade do slot usam o intervalo UTC fechado-aberto [dia, dia seguinte), abrangendo registros legados com horários não zerados.
- As duas relações são limitadas à academia autenticada. Preserva a política existente de capacidade: SCHEDULED e CHECKED_IN ocupam vaga; CANCELED e NO_SHOW não bloqueiam nova reserva.
- Leitura de aluno/slot, verificação de duplicidade, contagem e INSERT permanecem na transação Serializable, com até três tentativas de conflito P2034. Esgotamento retorna HTTP 409, sem afirmar criação.
- Não altera dados históricos, não cria migration, nem presume reconciliação de reservas antigas já duplicadas ou timestamps de origem ambígua. Eventual análise e saneamento de dados reais são operações separadas, sem exclusão automática.
- O fuso para determinar o dia atual do check-in e a regra de sobreposição entre slots distintos são assuntos separados; não introduz restrições comerciais/operacionais novas nesta correção.
- Regressões de calendário, concorrência real HTTP/PostgreSQL e isolamento adicionadas. **Evidência interna:** [PR #323](https://github.com/faabio3131/iron-fit-backend/pull/323) integrada na main `325eb1bf740e78a83b2d9e92c9bab4bdac5f9288`; [S0 pós-merge #48120845362](https://github.com/faabio3131/iron-fit-backend/actions/runs/48120845362) SUCCESS e CI/CodeQL/Gitleaks SUCCESS (4/4). Sem promoção a production.

## 08/12/2026 — Dia civil do auto check-in (A03-06 / IF-P1-01)

O auto check-in `POST /me/check-in` deriva o dia atual do fuso IANA configurado em `Gym.timezone`, lido no mesmo snapshot Serializable da reserva. Não usa o fuso do servidor ou do dispositivo do aluno. A reserva usa o dia civil codificado em UTC (não o instante de meia-noite local): intervalo [00:00Z, 00:00Z do dia seguinte), incluindo o último milissegundo e registros legados. O mesmo predicado é aplicado à consulta e à mutação condicional. Fuso inválido é rejeitado sem fallback silencioso. `checkedInAt` continua sendo o instante real UTC, e o evento `STUDENT_SELF_CHECK_IN` registra ISO 8601, dia civil e fuso, na mesma transação. Preservados matrícula ativa, isolamento tenant/user, proteção de concorrência e rollback da auditoria. O registro manual por ID da recepção e a política de elegibilidade de acesso físico não são redefinidos nesta etapa. Não altera reservas históricas nem exige migration.

Testes incluem virada UTC/local, UTC+14, horário de verão, ano bissexto, fuso inválido, limite exclusivo e E2E HTTP/PostgreSQL de duas datas diferentes. **Evidência interna:** [PR #324](https://github.com/faabio3131/iron-fit-backend/pull/324) integrada na main `ad7268c805c6c0dda6f387341ef2c7b03a4f48fe`; [S0 pós-merge #48125870227](https://github.com/faabio3131/iron-fit-backend/actions/runs/48125870227) SUCCESS e CI/CodeQL/Gitleaks SUCCESS (4/4). Sem promoção a production.

## 08/12/2026 — Complemento A03-03: elegibilidade e índice da ocorrência

Antes de consultar o slot, duplicidade ou capacidade, a transação Serializable de POST /schedules exige Student.status = ACTIVE no tenant autenticado. INACTIVE, SUSPENDED e CANCELED retornam 400 sem reservar vaga. A condição é reavaliada a cada retentativa; reativação legítima permite nova solicitação. Reservas existentes e check-in manual por ID não são alterados. Não se introduz regra financeira adicional.

Índice aditivo StudentSchedule(slotId, date) sustenta a busca por intervalo civil já certificada na #323. Migration 20261209010000_student_schedule_occurrence_index não altera linhas nem contém exclusões. Testes de instalação limpa e presença física do índice no PostgreSQL descartável, status não ativos, retentativa e reativação. A unicidade parcial por dia civil não é aplicada a legado sem inventário prévio de colisões (dia UTC, aluno, slot, SCHEDULED/CHECKED_IN). A garantia transacional canônica de duplicidade/lotação continua em vigor; uma constraint adicional de unicidade deve ser avaliada com inventário somente leitura antes de promover produção, sem excluir histórico. **Evidência interna:** [PR #328](https://github.com/faabio3131/iron-fit-backend/pull/328) integrada na main `c3c5feff1740bb805ebe02b70a8a233b39734c9c`; [S0 pós-merge #48218596677](https://github.com/faabio3131/iron-fit-backend/actions/runs/48218596677) SUCCESS e CI/CodeQL/Gitleaks SUCCESS (4/4). Sem promoção a production.

## 09/12/2026 — Inventário histórico sem mutação

Inventário de legado: `node scripts/audit-legacy-uniqueness.mjs` usa a conexão PostgreSQL já configurada no ambiente, transação REPEATABLE READ READ ONLY, cinco contagens agregadas (email lower/btrim, matrícula por academia/identidade, atribuição exata por usuário/academia/role incluindo global, ambiguidade de equipe, reserva ativa por aluno/slot/dia UTC). Não imprime identificadores, emails, credenciais nem dados de pessoas; sem UPDATE/DELETE/DDL. Ambiguidade de equipe pode sobrepor duplicidade de role e não equivale a duplicidade de um papel STUDENT legítimo; não somar categorias. A expressão SQL de email é uma triagem de variantes case/espacos comuns no PostgreSQL, não prova equivalência Unicode completa. Contagem física do ambiente real permanece não observada: executar no ambiente autorizado antes de eventual migration de unicidade/saneamento. Não criar constraint adicional sem essa evidência; as proteções transacionais e os bloqueios de ambiguidade já certificados continuam sendo autoridade para novas operações. O B6 comprova o inventário e os casos de colisão em PostgreSQL descartável, não a ausência de colisões em produção.
