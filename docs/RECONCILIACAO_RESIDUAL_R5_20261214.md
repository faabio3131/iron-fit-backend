# R5 — correções residuais do Backend (14/12/2026)

Base auditada: a46d3af49710a7ef628c391c3a150dffc31097ab, PR #349. Correções candidatas; não declarar PASS antes da execução da nova CI nem GO-LIVE antes de todos os gates.

| Achado | Alteração e teste |
|---|---|
| N-02 / NF-B01-01 | Partição do limite global de ingresso existente: auth e health recebem reserva limitada sem aumentar o teto agregado. Agregação sanitizada dos 429; teste das três classes e teto. Escala distribuída e topologia real ainda exigem edge/infra homologados. |
| NF-B01-03 | TRUST_PROXY_HOPS explícito em PROD e HOMOLOG com NODE_ENV=production. Fixtures de preflight atualizadas. |
| NF-B01-02 | Sinal operacional sanitizado na falha de persistência/auditoria break-glass, preservando exceção original e não repetindo provider. Regressão. |
| IA-01 / NF-B02-01 | Recuperação habilitada por padrão, switch explícito e validado; alerta agregado para reservas antigas. Teste de ciclo sem sobreposição e switch. |
| NF-B02-02/03/04 | Contraindicações canônicas no contexto, UUID canônico preservado na sanitização e case normalizado; aprovação humana e domínio continuam obrigatórios. Testes de contexto, redator e candidato. |
| N-04 | HUP/QUIT passam pelo handler de interrupção conservador; regressão HUP/TERM preserva marcador. |
| NEW-B04-03 | Regressão de cancelamento/expiração sem captura isolados: não autorizam PAID nem estorno de cobrança paga. Não criar conciliação manual que burle evidência. |
| Supply chain R4 | Fixados os SHAs de checkout e da versão v2 de gitleaks-action resolvida no GitHub. Push em production também aciona o gate; preservado o scanner existente. |
| N-01 | Divergência cromática explicitada como gate do proprietário; nenhuma mudança de UI ou de assets. |

Ainda não encerrados: prova de escala/proxy físico, regressões HTTP/PG completas de SEC-01/OAuth, corrida do recuperador, seleção de exercício compatível e semântica de consumo tardio, análise de índices com EXPLAIN e órfãos do snapshot, contrato read_at, integração Command/App, N-04 complemento de auditoria independente, parecer final. FIN-01 preserva AMBIGUOUS quando não há prova. Nenhuma migration ou deploy produtivo nesta rodada.

- S0 run 49207188688 proved that a health burst of 20 rejected legitimate Q readiness probes (80 requests plus follow-up). Rebalance fixed pools to general 400/250, auth 80/35, health 120/15 (burst/per second), retaining 600/300 aggregate and unchanged IP/auth limits. Do not reduce the real E2E workload. Added regression and pinned exact App candidate 41c95c94b92bdd20f711c510385e5f1e235122e4.
