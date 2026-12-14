# N-02 — Gate de ingress físico

A proteção de admissão HTTP do backend é por processo. A soma dos pools globais preserva o teto 600/300; autenticação e saúde têm reservas limitadas. A proteção por identidade e a concorrência de acesso físico continuam no backend.

O teste de regressão usa transporte HTTP e Express reais em loopback, proxy que substitui X-Forwarded-For com o endereço observado no socket, TRUST_PROXY_HOPS=1, e relógio determinístico exclusivamente para a contabilidade de tokens. Prova que a rotação de cabeçalho fornecido pelo cliente não cria fontes distintas e que o esgotamento de login não consome a reserva de saúde. O gate S0 também executa a carga HTTP real contra AppModule em banco descartável.

**Não equivale à homologação do proxy físico.** Antes de promover, colher evidências do ambiente real autorizado:
- inventariar réplicas, upstreams, portas expostas e rede privada; confirmar que somente o proxy autorizado alcança a porta do processo;
- confirmar cadeia de proxies de todos os caminhos possíveis; remover cabeçalhos de origem fornecidos pelo cliente no primeiro ingress e usar a origem real observada; configurar TRUST_PROXY_HOPS para a topologia comprovada, não por tentativa;
- se houver mais de um processo/instância, impor limite agregado em ingress compartilhado, sem multiplicar o teto por réplicas; testar também falha do limiter e ausência de bypass;
- executar carga controlada exclusivamente em HOMOLOG autorizado, verificar 429, Retry-After, saúde, autenticação, métricas de latência e ausência de bypass. Registrar SHA, ambiente, topologia e evidências;
- executar o preflight de TLS/DNS/CORS/readiness existente, com SHA e ambiente esperados.
Nenhum comando de alteração do servidor ou teste de estresse produtivo é autorizado por este documento. A indisponibilidade de terminal/infra mantém o gate físico aberto.

## Inventário físico somente leitura, 14/12/2026
Host vmi3692211 confirmado via SSH autenticado. PROD atual d045e9d59be2982b337e74f19f2209421f686c03: uma instância API, porta 3333 publicada somente em 127.0.0.1; web 3000 somente em 127.0.0.1; PostgreSQL sem porta host pública. Nginx Proxy Manager 2.16.0, vhost api.ironfitcore.com.br para ironfit-api-1:3333, um salto, X-Forwarded-For=$proxy_add_x_forwarded_for. GET liveness HTTPS retornou status ok e SHA esperado do runtime antigo. A rede proxy-net é compartilhada por 12 containers: hop count sozinho não distingue um peer lateral. Por isso o candidato agora exige TRUST_PROXY_IPS exato, além de TRUST_PROXY_HOPS, com teste HTTP de origem lateral não autorizada. Nunca confiar na sub-rede inteira, nem gravar IP efêmero no código. Configurar IP real verificado do proxy na janela de homologação/promoção; revisar estabilidade do endereço e segmentação. Nenhuma alteração física no NPM/API/DB nesta rodada.
Não foi encontrada instância IRON HOMOLOG em execução. Carga S0 em CI é aprovada, mas a carga no ingress físico do candidato permanece gate de homologação; não fazer stress do PROD.
