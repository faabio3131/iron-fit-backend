# O9 — Agenda Premium — API Read Model

Status: **CANDIDATE**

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
- Regressões de calendário, concorrência real HTTP/PostgreSQL e isolamento adicionadas. CI da candidata pendente.

## 08/12/2026 — Dia civil do auto check-in (A03-06 / IF-P1-01)

O auto check-in `POST /me/check-in` deriva o dia atual do fuso IANA configurado em `Gym.timezone`, lido no mesmo snapshot Serializable da reserva. Não usa o fuso do servidor ou do dispositivo do aluno. A reserva usa o dia civil codificado em UTC (não o instante de meia-noite local): intervalo [00:00Z, 00:00Z do dia seguinte), incluindo o último milissegundo e registros legados. O mesmo predicado é aplicado à consulta e à mutação condicional. Fuso inválido é rejeitado sem fallback silencioso. `checkedInAt` continua sendo o instante real UTC, e o evento `STUDENT_SELF_CHECK_IN` registra ISO 8601, dia civil e fuso, na mesma transação. Preservados matrícula ativa, isolamento tenant/user, proteção de concorrência e rollback da auditoria. O registro manual por ID da recepção e a política de elegibilidade de acesso físico não são redefinidos nesta etapa. Não altera reservas históricas nem exige migration.

Testes incluem virada UTC/local, UTC+14, horário de verão, ano bissexto, fuso inválido, limite exclusivo e E2E HTTP/PostgreSQL de duas datas diferentes. CI da candidata pendente.

## 08/12/2026 — Complemento A03-03: elegibilidade e índice da ocorrência

Antes de consultar o slot, duplicidade ou capacidade, a transação Serializable de POST /schedules exige Student.status = ACTIVE no tenant autenticado. INACTIVE, SUSPENDED e CANCELED retornam 400 sem reservar vaga. A condição é reavaliada a cada retentativa; reativação legítima permite nova solicitação. Reservas existentes e check-in manual por ID não são alterados. Não se introduz regra financeira adicional.

Índice aditivo StudentSchedule(slotId, date) sustenta a busca por intervalo civil já certificada na #323. Migration 20261209010000_student_schedule_occurrence_index não altera linhas nem contém exclusões. Testes de instalação limpa e presença física do índice no PostgreSQL descartável, status não ativos, retentativa e reativação. A unicidade parcial por dia civil não é aplicada a legado sem inventário prévio de colisões (dia UTC, aluno, slot, SCHEDULED/CHECKED_IN). A garantia transacional canônica de duplicidade/lotação continua em vigor; uma constraint adicional de unicidade deve ser avaliada com inventário somente leitura antes de promover produção, sem excluir histórico. CI candidata pendente.
