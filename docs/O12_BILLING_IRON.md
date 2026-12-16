# O12 — Billing IRON / Assinatura IRON

Status: **RECONCILED — FM COMMAND AUTHORITY ONLY; P3 CLIENT COMMERCIAL E2E OPEN**

Escopo: FM Tecnologia → academia. Este domínio permanece separado do Financeiro Academia (academia → aluno).

## CURRENT reconciliado

O engine histórico de SaaS Billing do IRON permanece no código apenas como implementação legada/compatibilidade e fonte de leitura enquanto a migração para o FM Command é concluída.

Ele contém:
- preços publicados;
- checkout idempotente;
- upgrade/downgrade;
- cancelamento;
- invoices;
- recorrência;
- dunning;
- refund;
- reconciliation;
- provider boundary interno.

Essas capacidades **não são mais expostas como autoridade pública de mutação do IRON**.

## Autoridade atual

A autoridade de billing FM Tecnologia → academia é exclusivamente:

**FM Command**

O IRON não aceita mais localmente:
- criação de preço;
- checkout;
- troca de plano;
- cancelamento;
- refund;
- recurrence;
- dunning;
- reconcile;
- webhook de provider.

Rotas públicas mutantes foram removidas do `SaasBillingController`.

## Superfície de compatibilidade

Permanecem apenas:

- `GET /saas-billing/authority`
- `GET /saas-billing/prices`
- `GET /saas-billing/current`

`GET /saas-billing/authority` declara:

- `billingAuthority = FM_COMMAND`;
- `localMutationsEnabled = false`;
- `providerWebhooksAccepted = false`;
- `mode = COMMAND_CENTRALIZED`.

`GET /saas-billing/current` expõe somente projeção legada read-only e inclui:

- `projection = LEGACY_READ_ONLY`;
- metadados de autoridade FM Command.

Essa projeção não concede autoridade comercial ao IRON e deve ser substituída pela leitura canônica do Command assim que o contrato runtime de billing por produto estiver disponível.

## Segurança

- tenant continua derivado da identidade autenticada;
- leitura continua protegida por OWNER/SUPER_ADMIN + step-up;
- Financeiro Academia não é reutilizado;
- webhook externo não entra mais pelo runtime IRON;
- gateway/provider FM pertence ao Command;
- nenhuma credencial de provider deve existir na superfície do tenant IRON.

## Próximo gate

Fechar a jornada canônica no Command:

**plano → subscription → invoice → gateway FM → payment confirmation → Command → entitlement/licença IRON**

Somente então a UI “Assinatura IRON” poderá reativar ações comerciais através de contrato governado do Command.

---

## 2026-11-17 — P3 / Assinatura IRON: pendências descobertas em teste visual real

**Estado:** `OPEN — COMMERCIAL CLIENT JOURNEY NOT CERTIFIED` (autoridade FM Command reconciliada; produto cliente e integração física não certificados).
**Origem:** navegação autenticada como QA IRON OWNER em `app.ironfitcore.com.br`, 17/11/2026; ver código `iron-fit-app/src/components/SaasBillingPanel.tsx` e `src/web/CommercialWebApp.tsx` em `production`, backend `src/modules/commercial/iron-commercial-checkout.{controller,service}.ts` em `production`, FM Command `src/application/billing/iron-commerce-provisioning.ts` e `src/app/api/internal/iron/commerce/checkout/route.ts` em `main`.
**Responsabilidade:** backend IRON = autenticação, tenant, entitlement e proxy mínimo; Web IRON = autosserviço do proprietário; FM Command = autoridade de plano, fatura, pagamento, assinatura e licença; Cakto = checkout e evento de pagamento. **Financeiro academia→aluno não participa dessa jornada.**

### Evidências reproduzíveis — NÃO declarar concluído

1. A Web mostra **“Contratação indisponível até a configuração comercial dos planos”**, sem ofertas nem botões de compra. No `SaasBillingPanel.tsx`, o mesmo texto é usado quando `GET /commercial/billing/offers` falha, retorna lista inválida ou não há ofertas: **causa específica em Contabo não comprovada**; investigar resposta real e logs sanitizados, não presumir ausência de cadastro.
2. O cartão “Situação conhecida no IRON” consulta `GET /saas-billing/current` (`LEGACY_READ_ONLY`). Mostra “Não registrado / Não informado / nenhuma fatura histórica”, que **não é consulta canônica do Command** e não prova falta de assinatura/entitlement do cliente.
3. O fluxo normal renderiza `<SaasBillingPanel canPurchase={can('OWNER')} ... />`. Porém, no ramo `blocked` de `CommercialWebApp.tsx`, renderiza `<SaasBillingPanel ... />` **sem `canPurchase`**, deixando-o `false`: proprietário com trial vencido/suspenso pode ficar sem contratação para regularização. Corrigir preservando proteção server-side e política comercial canônica.
4. O endpoint `GET /commercial/billing/offers` exige JWT, OWNER e step-up. O proxy exige configuração `IRON_FMCC_COMMERCE_URL`/`IRON_FMCC_COMMERCE_TOKEN`; o Command exige sua rota Cakto ativa PROD, controle S2S, ofertas Cakto oficiais, mapeamentos `commercialPlanCode -> IRON plan/version` publicados. A existência do código **não confirma** essas condições no runtime.
5. O endpoint `POST /commercial/billing/checkout` aceita oferta validada, usa idempotência e devolve URL Cakto com fatura canônica; redirecionamento **não concede licença**. Testes unitários/mockados não substituem compra, webhook, outbox e readback reais.
6. A tela mostra texto de arquitetura (autoridade corporativa, engine antigo e “registro local”), em vez de uma experiência comercial clara para proprietário: lacuna de UX mesmo quando backend está correto.

### WPs obrigatórios — ordem de dependência

- [ ] **P3-IRON-01 — Diagnóstico físico sem mutação:** consultar `GET /commercial/billing/offers` com sessão QA OWNER e step-up ativo; diferenciar 401/403, 503, catálogo vazio e falha de contrato; conferir conectividade S2S IRON→Command, estado do catálogo, status de rota e mapeamentos, sem imprimir/alterar secrets. Evidenciar resposta sanitizada, runtime SHA e ambiente.
- [ ] **P3-IRON-02 — Catálogo comercial canônico:** reconciliar quatro planos IRON e ofertas mensais/anuais oficiais, preços, entitlements e versões publicadas; comparar `Command product plan mapping` ↔ `IRON plan/version` ↔ `Cakto offer`; evitar oferta órfã, valor divergente e troca entre mensal/anual. Habilitação comercial externa somente com configuração/credenciais oficiais e gate de segurança.
- [ ] **P3-IRON-03 — Read-model oficial por academia:** fornecer/consumir contrato autenticado S2S **canônico** para plano, status, período, próxima cobrança, faturas/pagamentos e histórico do cliente. Verificar antes se contrato já existe; não inventar API. Distinguir fonte, freshness e `unknown`; não fazer “Não registrado” de dados legados parecer ausência de assinatura real. O Command continua fonte de verdade de billing.
- [ ] **P3-IRON-04 — Recuperação comercial bloqueada:** garantir que OWNER autenticado consiga consultar ofertas e solicitar contratação/regularização mesmo com trial expirado ou assinatura suspensa quando permitido pelo Command; step-up ativo e autorização backend obrigatórios; impedir bypass de acesso operacional/entitlement até pagamento verificado.
- [ ] **P3-IRON-05 — Área do cliente utilizável:** mostrar comparador de planos/preços e periodicidade reais; plano/status atual; próxima renovação; faturas e recibos; histórico; ações de contratar, trocar plano ou cancelar **somente via contratos reais e autorização**. Falhas devem ter mensagens específicas e seguras. Remover jargão interno, JSON, indicadores enganadores; não criar botão inerte.
- [ ] **P3-IRON-06 — Ciclo comercial E2E:** testar cadastro/trial → OWNER → seleção da oferta → fatura idempotente → Cakto real autorizado → webhook assinado validado → ledger/outbox Command → entitlement IRON → atualização da UI; incluir renovação, falha/atraso, grace, suspensão, reativação, upgrade/downgrade, cancelamento/refund quando política autorizar. Sem transação real, `IMPLEMENTED / EXTERNAL BLOCKER`, nunca `PRODUCTION HOMOLOGATED`.
- [ ] **P3-IRON-07 — Segurança, CI e publicação:** regressões de role (OWNER, SUPER_ADMIN, MANAGER, RECEPTION, TRAINER, STUDENT), step-up/MFA, tenant mismatch, spoofing, replay, idempotência, URL de checkout, assinaturas webhook, duplicate/reordered events, valor/ciclo divergentes, cross-tenant, falhas S2S, expiração de sessão. Executar CI backend/Web/Command; auditar diff; merge com gate; conferir versão real Contabo/health; smoke autenticado por academia. Nenhum ambiente é homologado pela aprovação da CI isolada.

### Definition of Done específico / gate de release

- [ ] Na conta QA OWNER, ofertas elegíveis exibidas com **valores e ciclos oficiais verificáveis**, ou estado indisponível com **motivo real e seguro**; erros 401/403/503 não mascarados como “planos não configurados”.
- [ ] Contratação/regularização pelo proprietário funciona inclusive em estado comercial bloqueado, quando elegível; role/step-up/tenant e entitlement não podem ser burlados.
- [ ] Assinatura, faturas e renovação são lidas do Command e correspondem à academia autenticada; projeções legadas identificadas e nunca apresentadas como verdade canônica.
- [ ] Compra real autorizada, webhook, licença e readback certificados em ambiente apropriado; sem evidência externa o gate P3 e `COMMERCIAL E2E PASS` **continuam ABERTOS**.
- [ ] CI e E2E de regressão verdes nos SHAs finais; deploy físico verificado por SHA, health e navegação real; sem cobrança/ativação duplicada nem segredo em logs.

**Dependências:** [Macro P #243](https://github.com/faabio3131/iron-fit-backend/issues/243); [FM Command — código canônico](https://github.com/faabio3131/FM-CONTROL-CENTER); [IRON app — painel atual](https://github.com/faabio3131/iron-fit-app/blob/production/src/components/SaasBillingPanel.tsx).

**Não confundir:** esta atualização é **documentação de gaps**, não implementação, PASS, deploy ou autorização para cobrança real.

### CURRENT — consolidação 18/11/2026 (candidatas, não produção)
- #132 fallback legado desacoplado: CI #44439235505 SUCCESS no HEAD anterior. Owner bloqueado já corrigido pelas entregas #258/#223; não reimplementar.
- P3-IRON-03 histórico e pagamentos: Command #218 inclui invoices de toda a academia vinculada, até 24 com indicação de truncamento, data da fatura e status/data de registro do pagamento; proxy valida e filtra dados sensíveis; app apresenta os fatos. Campo de próxima cobrança do provider não existe no ledger: `paidThrough` é cobertura registrada, não data confirmada de renovação. Recibo fiscal/gateway não é fabricado.
- P3-IRON-04/05 recuperação pós-reload: mesma oferta e única fatura pendente, mesmo tenant/produto/customer/gateway/valor, sob lock de assinatura; novo request id vincula a fatura original sem criar outra assinatura. Status pago ou distinto permanece bloqueado. Alteração em Command #218, a certificar.
- P3-IRON-05 ações de mudança/cancelamento: C06 do Command registra intenções administrativas `awaiting_policy` e rejeições, não autoriza execução de IRON. Não usar rota humana ou implementar política inventada. Permanecem OPEN até contrato canônico de autosserviço e política efetivamente executável. Sem confundir com webhook de cancelamento já construído.
- P3-IRON-01/02/06/07 mantêm os critérios originais. Sem nova integração antes do fechamento residual, conforme determinação do proprietário.

### CURRENT — contrato oficial de renovação e gestão (18/11/2026 BRT)
- Cakto documenta OAuth `POST /public_api/token/`, pedidos `GET /public_api/orders/{id}/`, assinaturas `GET /public_api/subscriptions/{id}/` e `next_payment_date`. Fontes: https://docs.cakto.com.br/comece-aqui/primeira-chamada ; https://docs.cakto.com.br/api-reference/orders/retrieve ; https://docs.cakto.com.br/api-reference/subscriptions/retrieve . #218 implementa readback opcional governado (read orders/read subscriptions), vinculado ao pedido original e `sck` assinado, produto/oferta/ciclo, sem expor dados privados. #277/#132 transportam/apresentam metadata de renovação; indisponível quando não confirmada. Não estima usando paidThrough.
- Portal oficial comprador https://assinatura.cakto.com.br/ (https://www.cakto.com.br/contato): gestão/cancelamento pelo comprador autenticado independentemente. UI apresenta apenas para contrato Cakto comprovado, não encaminha PII nem tokens, não muda status ao abrir; webhook/outbox continua autoridade. Cancelamento direto via API existe, mas seu contrato descreve encerramento imediato, enquanto o fluxo comercial preserva período pago; não criar mutação sem política reconciliada. Mudança de oferta não documentada como operação direta; continua OPEN. Recibo oficial continua não comprovado. A nova implementação ainda não certificada nem integrada.

### CURRENT — recibos oficiais de pagamento
Cakto documenta POST /public_api/orders/{id}/resend_approved_email/ (https://docs.cakto.com.br/api-reference/orders/resend-approved-email), com escopo write orders, restrito a pedidos pagos, enviado exclusivamente ao endereço original do pedido, sem alterar acesso. Candidatas #218/#277/#132 implementam este fluxo. OWNER/JWT/step-up, tenant derivado da sessão, ID de fatura opaco, validação no ledger de produto, evento assinado e gateway ativo, cooldown de 2 min e máximo 5 tentativas/h por academia, replay bloqueado; resposta confirma aceitação e não entrega nem liquidação. Credenciais Cakto `FMCC_CAKTO_RECEIPT_CLIENT_ID/SECRET` permanecem no Command/Vault. Falha incerta não dispara novo envio automático. Recibo de pagamento distinto de documento fiscal. Fonte: https://ajuda.cakto.com.br/pt-br/articles/102-por-que-nao-recebi-o-e-mail-da-cakto. Certificação interna no HEAD novo requerida, entrega física externa.

---

## 2026-12-07 — Adendo à decisão comercial de 27/11/2026: upgrade na janela de renovação, ativação imediata (Alternativa A)

**Autoridade:** decisão comercial explícita do proprietário, de 07/12/2026, que esclarece a política aprovada em 27/11/2026. Este adendo prevalece sobre interpretações anteriores de que os novos entitlements deveriam aguardar a data da renovação. O FM Command continua sendo a única autoridade de billing FM Tecnologia → academia; o IRON aplica os entitlements mediante evento governado. Não altera o Financeiro Academia → aluno.

1. **Janela e elegibilidade:** oferecer somente upgrade para plano de preço superior do mesmo ciclo (`monthly` → `monthly` ou `yearly` → `yearly`), durante os **5 dias imediatamente anteriores** a `paidThrough`. Downgrade, migração de ciclo e troca por plano de igual ou menor valor não são permitidos por essa política.
2. **Contratação e pagamento:** contratar o **preço integral do novo plano** pelo checkout Cakto vinculado à fatura canônica do FM Command. Não há prorrata nem cobrança da diferença entre preços.
3. **Ativação de direitos:** **após confirmação e reconciliação financeira válida no FM Command**, liberar **imediatamente** no IRON as cotas e funcionalidades do novo plano por meio do outbox e da transição governada da licença. A simples abertura do checkout, pagamento pendente ou notificação não validada não concede direitos.
4. **Recorrência substituída:** encerrar a recorrência do plano anterior, com cancelamento governado e idempotente junto à Cakto, para impedir renovação/cobrança duplicada; preservar a evidência e o tratamento de falhas/retries sem presumir sucesso externo.
5. **Período financeiro:** o ciclo pago do plano superior começa **somente** ao final do período já pago da assinatura substituída (`superseded.paidThrough`), preservando os dias remanescentes. A ativação antecipada das cotas é benefício comercial intencional e **não** encurta nem reinicia o período pago anterior.
6. **Convenção de duração:** a decisão comercial menciona “30 ou 365 dias” para as modalidades mensal/anual. O CURRENT do FM Command utiliza **1 ou 12 meses calendário** (`setUTCMonth`); não converter essa regra técnica para dias fixos sem decisão explícita e testes de borda de calendário.

**Fonte de decisão canônica:** [FM Command — registro do adendo da decisão comercial](https://github.com/faabio3131/FM-CONTROL-CENTER/blob/docs/iron-upgrade-ativacao-imediata-20261207/docs/IRON_COMMERCIAL_DECISION_2026-11-27_IMMEDIATE_UPGRADE.md).

**Rastreabilidade do CURRENT:** `src/domain/billing/iron-upgrade-at-renewal.ts` (elegibilidade); `src/application/billing/cakto-iron-product-billing.ts` (pagamento/ledger/outbox); `src/application/billing/iron-entitlement-outbox-worker.ts` (entrega); `src/application/billing/iron-superseded-cancel-worker.ts` (recorrência); `iron-fit-backend/src/modules/product-entitlements/tenant-product-subscription-lifecycle.service.ts` (entitlement); `FM-CONTROL-CENTER/tests/iron-upgrade-at-renewal.integration.test.ts` (asserções históricas).

**Gate de certificação:** política registrada e compatível com o fluxo do código examinado, **não** equivalendo a compra real, confirmação Cakto em produção, CI atual PASS, deploy Contabo ou certificação comercial E2E. Macro P/P3 permanece OPEN até evidência externa e operacional.

## 09/12/2026 — Reconciliação do fechamento comercial interno

Composição reconciliada: Command `4f04cbd208fd9885a73b92efa0d20f26cee5cbfa` (PG #47944664629, 2/2 integração Cakto/upgrade e 52/52 provider/readback/outbox/eligibilidade); App main `cdf7680da4583e61bec6a8771d1006317ec7b7c7` e pin S0 `b0dc7b17f80879c53eab2d99bedfbb0c2bff5bd7` têm árvore idêntica `7fd9c6d1d9f02abcb3feae3fe8e79d733b9547db`. S0 #48292931087 confirmou 4/4 interoperabilidade S2S e suítes Command adicionais. A candidata estende o E2E existente para preparar a fatura integral R$297, retomar a mesma fatura, provar ausência de licença antes do pagamento, conciliar evento assinado com readback simulado, entregar outbox ao Nest/PostgreSQL real via loopback, verificar período exato ancorado no fim anterior e cancelamento simulado da recorrência antiga pelo worker real. Nenhuma mudança em regra comercial, preço, UI, código produtivo, schema ou provider. CI candidata pendente; Cakto real, contagem física de legado e GO-LIVE separados.

A decisão de 07/12/2026 permanece vigente. A contagem do banco real e homologações externas não são inferidas do E2E isolado. Evidência viva: [#243](https://github.com/faabio3131/iron-fit-backend/issues/243).

Reteste da #333: S0 [#48295489002](https://github.com/faabio3131/iron-fit-backend/actions/runs/48295489002) falhou exclusivamente na asserção inicial do novo E2E cruzado: node-postgres retorna `BIGINT` amount_minor como texto decimal, recebido "29700" versus número 29700; valor e status pending corretos. Corrigidas as duas leituras SQL (pending/paid) com cast explícito para texto e igualdade estrita em centavos; oráculo independente de calendário ajustado para clamp no fim do mês UTC, mantendo comparação exata. Nenhuma alteração em schema, runtime, preços ou política; gates preservados, reteste integral necessário.

### 10/12/2026 — DELTA de fronteira de autoridade (candidata)
Atribuição e transição locais HTTP bloqueadas fora de sandbox explicitamente autorizado, com step-up. O FM Command permanece a autoridade comercial conforme #317; trial e S2S canônicos não foram alterados. Seed demo protegido por runtime, opt-in, banco local descartável e credenciais explícitas, sem log de senha. CI pendente; nenhuma operação de produção. CURRENT #243.


### Delta pós-auditoria — regra #317 e histórico
A política de lançamento aceita FM_COMMAND_CAKTO_FULL_UPGRADE_AT_RENEWAL e NOT_AVAILABLE_V1; valores antigos permanecem somente para leitura dos snapshots históricos imutáveis. Novas aprovações exigem a política atual. A resposta current distingue a autoridade comercial FM Command do snapshot congelado, sem reescrever o hash. Trial publicado não pode ter preço ativo nem liberar capacidade excluída. Operações financeiras legadas somente no sandbox descartável explícito. Migration aditiva de enum sem alteração de dados existentes; certificação e aprovação de matriz candidata ainda necessárias. Sem deploy.
