# IRON — Bloco 4: Identidade e Segurança Comercial

Status: CERTIFIED — implementação interna concluída e promovida em `main` pelo PR #60. Entrega real de e-mail continua dependência externa de homologação.

## Autoridade canônica

A autoridade de identidade permanece em User + Session + UserRole/RBAC + tenant-context. Não foi criado sistema paralelo de autenticação.

Cadastro público comercial canônico: POST /commercial/trial/start. O endpoint histórico /auth/register deixa de ser superfície pública para impedir criação de usuário órfão e bypass do provisioning/tenant.

## Senha

Novas senhas e trocas/reset exigem 12–128 caracteres com maiúscula, minúscula, número e símbolo. Login e step-up continuam aceitando o formato de senha atual para não bloquear contas legadas; a política forte é aplicada na próxima criação/troca.

## Sessão, refresh e revogação

Access JWT inclui sid e JwtStrategy valida a Session canônica em toda requisição autenticada.

Refresh:
- segredo opaco armazenado somente por hash;
- rotação atômica;
- hash anterior preservado apenas para detecção de replay;
- reuse do refresh anterior revoga a família/session;
- idle TTL de 30 dias;
- lifetime absoluto de 90 dias;
- logout/revogação torna o access JWT imediatamente inválido porque o sid é verificado no servidor.

Lista e revogação de sessões são tenant-independent e user-scoped. Operações de revogação administrativa do próprio usuário exigem step-up.

## Rate limiting / brute force / abuse

AuthRateLimitBucket é a autoridade física de rate-limit; AuditLog não é usado para decidir bloqueio.

Buckets independentes cobrem:
- requests de login por IP;
- falhas de login por identidade/IP;
- signup público por IP/e-mail;
- recovery/verificação por IP/e-mail.

O IP usado por rate-limit é req.ip. TRUST_PROXY_HOPS deve refletir a topologia real; valor incorreto não deve ser habilitado por conveniência.

## Anti-enumeration

Login usa mensagem genérica de credenciais e executa bcrypt também para identidade inexistente.

Password reset e email verification sempre respondem accepted=true independentemente de existência da conta.

Signup retorna erro comercial genérico para conflito e não informa qual campo já existe.

## MFA

MFA usa TOTP RFC 6238 compatível (SHA-1/30 s/6 dígitos) com janela ±1 step.

O segredo TOTP é cifrado AES-256-GCM com MFA_ENCRYPTION_KEY externa ao repositório. Recovery codes são emitidos uma única vez e persistidos somente por hash.

Fluxos:
- setup requer senha atual;
- confirmação exige TOTP válido;
- login com MFA habilitado nunca cria Session sem segundo fator;
- recovery code é one-time;
- enable/disable MFA revoga sessões existentes.

## Step-up

Alteração de senha, alteração de e-mail, revogação de sessões e disable MFA exigem senha atual e, quando MFA está habilitado, TOTP ou recovery code válido.

## Password reset / email verification / email change

AuthActionToken é one-time, possui TTL, hash do segredo, consumedAt e ciphertext de entrega cifrado por AUTH_ACTION_TOKEN_ENCRYPTION_KEY.

O backend implementa emissão e consumo seguros. A entrega real de e-mail é dependência externa: os registros ficam PENDING até um adapter de e-mail homologado ser conectado. Nenhuma homologação de provider de e-mail é declarada neste bloco.

Password reset e email change revogam sessões ativas.

## Segurança de logs e secrets

AuditService redige password/currentPassword/newPassword/token/refresh/MFA/recoveryCode/deliveryCiphertext e demais segredos conhecidos.

JWT_SECRET, MFA_ENCRYPTION_KEY e AUTH_ACTION_TOKEN_ENCRYPTION_KEY permanecem apenas em secret store/env.

## E-mail verificado

AUTH_REQUIRE_VERIFIED_EMAIL controla a exigência de verificação. O default do exemplo permanece false até existir entrega de e-mail real homologada. Ativar true sem provider de entrega bloquearia usuários legitimamente, portanto essa ativação pertence ao gate físico de infraestrutura/homologação.

## Gate

CANDIDATE somente pode ser promovido após Prisma generate, lint/typecheck, build, regressão S0–S12 aplicável, testes adversariais B4, branch CI, Web/mobile CI, PR CI, mergeability, merge autorizado e CI pós-merge.

## 08/12/2026 — A03-07: criação e convite transacionais da equipe

`POST /users` e `POST /users/invite` usam o mesmo núcleo de criação Serializable: releitura da autoridade ativa do ator, escopo de academia, verificação do email normalizado, criação de User/UserRole e gravação da auditoria. A criação por academia exige role; a rota administrativa global explícita sem role conserva a compatibilidade anterior. Não se altera a matriz RBAC, nem se atribuem vínculos a identidades existentes por inferência de email.

O convite mantém a senha inicial aleatória não exposta e reutiliza diretamente `AuthSecurityService.issueActionToken` com `PASSWORD_RESET` e o mesmo cliente transacional. O AuthActionToken cifrado em PENDING, os eventos USER_CREATED, USER_ROLE_ASSIGNED, AUTH_PASSWORD_RESET_REQUESTED e USER_INVITE_REQUESTED são confirmados em conjunto. Falha de token, vínculo ou auditoria reverte o conjunto, permitindo repetir a criação após recuperação. O fluxo público de recuperação mantém a resposta anti-enumeração; não é usado para declarar sucesso de convite administrativo. O rate limit existente de recuperação permanece persistido fora da transação de negócio, inclusive após rollback. Colisões de unicidade retornam conflito; conflitos de serialização têm retentativas limitadas. A resposta do convite permanece compatível (accepted=true, PASSWORD_SETUP_EMAIL), significando apenas enfileiramento durável, não envio confirmado. Nenhum segredo é retornado ou incluído na auditoria. A entrega externa continua sujeita ao Macro G.

Testes dirigidos, concorrência HTTP real e rollback em PostgreSQL descartável via falha injetada na auditoria. **Evidência interna:** [PR #326](https://github.com/faabio3131/iron-fit-backend/pull/326) integrada na main `0009705fd2f5ae81011a7437b47d9aae7e04c34b`; [S0 pós-merge #48212130369](https://github.com/faabio3131/iron-fit-backend/actions/runs/48212130369) SUCCESS e CI/CodeQL/Gitleaks SUCCESS (4/4). Sem promoção a production.

## 09/12/2026 — Complemento A03-04: identidade canônica do aluno e consistência da matrícula

Após a integração da #329, POST /students normaliza e-mail (trim/lowercase) antes da validação no DTO e na fronteira do serviço. Academia ativa, entitlement/limite, resolução de identidade, matrícula existente, role STUDENT, vínculo e escrita são reavaliados na mesma transação Serializable a cada tentativa. A busca de identidade é insensível a maiúsculas/minúsculas; mais de uma correspondência é conflito, sem escolher nem fundir contas. Identidade ativa existente é reutilizada sem alterar nome, e-mail, senha ou demais direitos; cada academia pode ter uma matrícula do mesmo usuário. Matrícula na mesma academia, vínculo duplicado/revogado ou identidade inativa já existente retornam 409, sem gerar nova ativação por outra academia. A regularização de acesso é independente; o fluxo de novo aluno continua criando conta inicialmente inativa e convite de uso único. Não altera e-mails históricos, não faz merge de contas e não cria constraint global de unicidade case-insensitive sem inventário. Limites comerciais #325, isolamento, proteção de credenciais e atomicidade da auditoria preservados. Esgotamento P2034 e P2002 retornam 409.

**Evidência interna:** [PR #329](https://github.com/faabio3131/iron-fit-backend/pull/329) integrada na main `93eb0ce42c04cde92c3566281e1ebc9be4ad985a`; [S0 pós-merge #48221631819](https://github.com/faabio3131/iron-fit-backend/actions/runs/48221631819), CI #48221631566, CodeQL #48221631611, Gitleaks #48221631708 SUCCESS (4/4). Smoke pré-merge 1103/1103. Sem produção. Testes DTO, identidade ambígua, vínculo desativado, retentativa, concorrência HTTP/PostgreSQL e reuso legítimo entre academias.

## 09/12/2026 — Complemento A03-07: seleção de academia e gestão inequívoca da equipe

A gestão por userId respeita a academia ativa da sessão. GET /users e PATCH /users/:userId/membership/{status,role} revalidam o ator na mesma transação Serializable que lê o conjunto completo de vínculos locais do alvo. O MANAGER não recebe na listagem identidade com atribuição de autoridade igual/superior, mesmo se inativa; o OWNER não pode administrar outro OWNER por meio de vínculo secundário. CAS de id/gymId/roleId/active, auditoria atômica e revogação somente das sessões da academia desativada permanecem. Não há escolha arbitrária do primeiro UserRole.

Um vínculo de equipe único (OWNER/MANAGER/RECEPTION/TRAINER) pode coexistir com um vínculo STUDENT e com papéis de outras academias, sem reatribuição, revogação cruzada ou perda de direitos. Múltiplas linhas de equipe na mesma academia, inclusive duplicata inativa, não podem ser mutadas pela API baseada em userId: conflito 409, ou 403 quando a autoridade do ator não cobre todos os vínculos locais. O read model mantém o contrato utilizado por TeamManagementPanel: roleName=null e canManage=false para ambiguidade; membershipActive indica se há vínculo de equipe ativo e permissions contém apenas permissões de atribuições locais ativas para conta ativa, sem agregar outras academias. Na listagem global não há seleção de academia nem permissão efetiva de tenant ou ação de edição. Um SUPER_ADMIN vinculado indevidamente a uma academia não concede autoridade global: somente atribuição global canônica é reconhecida como SUPER_ADMIN.

Regressões S1/C02/O5 e B6 HTTP/PostgreSQL real verificam papéis legítimos, seleção explícita, escopo, conflitos, proteção contra escalada, no-op, CAS, auditoria e revogação seletiva. Preservados os contratos de autenticação, criação e convite, Web/mobile e dados históricos. Não se cria constraint de unicidade por userId/gymId que destruiria multi-papel; duplicatas legadas e inventário de unicidade serão reconciliados no delta próprio, sem saneamento destrutivo. **Evidência interna:** [PR #331](https://github.com/faabio3131/iron-fit-backend/pull/331), main `c5fa9162d8c8a58e8f280618269c5728a0208f42`, árvore `2b1a5b68f2bdbe5f1540f13300f3c80d7e8bfa43`, CI pré-merge 4/4 e pós-merge [S0 #48233242172](https://github.com/faabio3131/iron-fit-backend/actions/runs/48233242172), CI #48233242105, CodeQL #48233242065, Gitleaks #48233242110 SUCCESS (4/4); smoke pré-merge 1111/1111 e E2E integrado 10/10. Sem deploy. Evidência viva na [issue #243](https://github.com/faabio3131/iron-fit-backend/issues/243).

## 09/12/2026 — Reconciliação de unicidade

Inventário de legado: `node scripts/audit-legacy-uniqueness.mjs` usa a conexão PostgreSQL já configurada no ambiente, transação REPEATABLE READ READ ONLY, cinco contagens agregadas (email lower/btrim, matrícula por academia/identidade, atribuição exata por usuário/academia/role incluindo global, ambiguidade de equipe, reserva ativa por aluno/slot/dia UTC). Não imprime identificadores, emails, credenciais nem dados de pessoas; sem UPDATE/DELETE/DDL. Ambiguidade de equipe pode sobrepor duplicidade de role e não equivale a duplicidade de um papel STUDENT legítimo; não somar categorias. A expressão SQL de email é uma triagem de variantes case/espacos comuns no PostgreSQL, não prova equivalência Unicode completa. Contagem física do ambiente real permanece não observada: executar no ambiente autorizado antes de eventual migration de unicidade/saneamento. Não criar constraint adicional sem essa evidência; as proteções transacionais e os bloqueios de ambiguidade já certificados continuam sendo autoridade para novas operações. O B6 comprova o inventário e os casos de colisão em PostgreSQL descartável, não a ausência de colisões em produção.
