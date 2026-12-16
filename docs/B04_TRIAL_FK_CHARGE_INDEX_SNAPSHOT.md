# B04 — integridade, desempenho e tempo do snapshot

A migration 20261214100000_trial_gym_fk_charge_ordered_indexes adiciona FK validada Trial→Gym com ON DELETE RESTRICT e substitui índices Charge por DESC NULLS LAST. Histórico não é apagado nem reatribuído. Não se cria FK para user/subscription por inferência.

Preflight obrigatório, somente leitura no banco autorizado:
```sql
BEGIN READ ONLY;
SELECT count(*) AS orphan_trials
FROM "CommercialTrialProvisioning" t
LEFT JOIN "Gym" g ON g.id=t."gymId" WHERE g.id IS NULL;
SELECT count(*) AS charge_rows FROM "Charge";
COMMIT;
```
Zero órfãos é pré-condição. Em caso de órfão, parar promoção e reconciliar com evidência do provisionamento; não inventar tenant, apagar histórico ou desabilitar FK. Migration transacional falha nesse caso. Avaliar duração e locks de DDL em cópia restaurada antes da janela produtiva. Sem acesso ao banco real não há aprovação desse gate.

as_of representa âncora de travessia (coorte de Gym), page.read_at representa início da observação da página dentro da transação RepeatableRead. Status de trial é avaliado nessa observação. Páginas diferentes não representam snapshot MVCC global. Consumidor deve distinguir janela de leitura da âncora. Competência financeira do Command permanece intacta.

Certificação interna: teste PostgreSQL descartável com FK, EXPLAIN natural (ANALYZE, BUFFERS) sobre 28.800 cobranças sintéticas e travessia real incluindo NULL, datas iguais e isolamento. Exigir execução efetiva de CI.

## Evidência real preflight (14/12/2026)
Consulta SSH autorizada em transação READ ONLY: PostgreSQL 18.6; 3 provisionamentos comerciais, 0 órfãos de Gym, 6 cobranças e 0 dueDate NULL. O SHA produtivo ainda não contém a migration candidata (0 FK/0 índices novos). Nenhuma DDL aplicada. Revalidar contagem no momento da promoção, pois dados podem mudar.
