# FIN-01 — governança de pagamento ambíguo

Status: engenharia e regressões internas; homologação externa real não comprovada.

1. OWNER autorizado, academia correta, conta financeira vinculada e step-up vigente.
2. Usar exclusivamente POST /financial/charges/:id/reconcile-payment. O backend resolve a referência de checkout e o segredo no Vault. Não fornecer token, status ou comprovante manual para alterar a baixa.
3. Obter evidência oficial do gateway de todos os pagamentos relacionados ao checkout, referência, valor, moeda e estado. Mercado Pago: somente excluir tentativa cancelada terminal quando o próprio provedor comprovar captured=false, date_approved=null e amount_refunded=0. Ausência de campo, pagamento pendente ou mais de uma captura mantém AMBIGUOUS.
4. AMBIGUOUS não baixa nem estorna. Em cobrança já baixada, divergência exige revisão. Depois de expirar ou concluir a tentativa pendente, repetir a reconciliação oficial; nunca criar uma baixa paralela.
5. Certificação externa exige checkout autorizado de homologação, respostas verificáveis do gateway sem segredos/PAN/CVV, trilha de auditoria com referências de tentativas excluídas e prova de exatamente uma baixa idempotente. Não executar compra real sem autorização específica. Não confundir os testes de transporte/serviço sintéticos com essa prova.
6. Uma operação interna bem-sucedida não representa homologação do Mercado Pago ou liberação para produção.

Os novos testes verificam AMBIGUOUS em cobrança pendente e já paga, ausência de mutação e emissão da evidência auditável para tentativa terminal não capturada. O teste real de provider permanece gate externo.

## Inventário real (14/12/2026)
Consulta READ ONLY no PostgreSQL produtivo: 0 cobranças com gatewayChargeId; 0 checkouts Mercado Pago; 0 conexões TENANT Mercado Pago, 0 ativas. Portanto não existe caso real para verificar no gateway neste ambiente. Regressões internas não substituem habilitação/credencial oficial e cenário de homologação com evidência de captura/pendência. Nenhuma transação financeira criada ou alterada.
