# astolfo-bot

Bot de whatsapp para animar o grupo

## Desenvolvimento

Prepare o [banco de dados local](#banco-de-dados-local) e inicie o Nuxt com o Docker Compose:

```sh
docker compose up -d --build --wait
docker compose logs -f nuxt
```

A aplicação fica disponível em [http://127.0.0.1:3000](http://127.0.0.1:3000). Após alterar o código, repita `docker compose up -d --build --wait` para rodar o novo build.

Para desenvolver diretamente no host com recarga automática, use Node.js 26. Com o nvm, `nvm install` lê a versão do `.nvmrc` e a ativa no terminal atual.

```sh
docker compose stop nuxt
docker compose up -d --wait postgres
npm ci
npm run dev
```

A aplicação estará disponível em [http://localhost:3000](http://localhost:3000).

```sh
npm run typecheck # Verifica os tipos do TypeScript e dos componentes Vue
npm run build    # Gera o build de produção
npm run preview  # Abre uma prévia local do build
```

`npm test` requer o PostgreSQL local em execução. A suíte gera o build de produção, sobe um servidor Nuxt de teste e faz requisições HTTP com o banco real.

### Banco de dados local

Na primeira configuração, gere o `.env.development` com uma senha local. O Git ignora esse arquivo.

```sh
(
  umask 077
  set -C
  printf 'POSTGRES_DB=astolfo_bot\nPOSTGRES_USER=astolfo\nPOSTGRES_PASSWORD=%s\n' \
    "$(openssl rand -hex 24)" > .env.development
)
```

Para subir apenas o PostgreSQL 19.0, execute `docker compose up -d --wait postgres`. O banco `astolfo_bot` fica disponível em `127.0.0.1:5432` com o usuário `astolfo` e a senha do `.env.development`. Use `docker compose stop postgres` para parar o serviço. Os dados ficam no volume `postgres_data`.

Quando `DATABASE_URL` está definida, a aplicação usa essa URL em vez de `PGHOST` e das variáveis `POSTGRES_*`. Para o Preview da Vercel, use a URL fornecida pela Neon. O `pg` ativa SSL com verificação do certificado por padrão para a URL e respeita os parâmetros SSL nela definidos. Em uma URL para PostgreSQL local sem TLS, use `sslmode=disable`.

`GET /api/v1/status` retorna `timestamp` em UTC, em formato ISO 8601, e `database` com `version`, `maxConnections` e `openConnections`. A contagem inclui todas as conexões de clientes abertas na instância, inclusive as ociosas.

### Evolution GO local

O Evolution GO 0.7.3 roda em um projeto Docker Compose separado, com PostgreSQL próprio para os bancos `evogo_auth` e `evogo_users`. Suba primeiro o Compose do Nuxt para criar a rede compartilhada `astolfo-bot-webhook`. Na primeira instalação, gere o `.env.evolution` na raiz do repositório. O Git ignora esse arquivo.

```sh
(
  umask 077
  set -C
  printf 'EVOLUTION_GLOBAL_API_KEY=%s\nEVOLUTION_POSTGRES_PASSWORD=%s\n' \
    "$(openssl rand -hex 32)" "$(openssl rand -hex 24)" > .env.evolution
)
docker compose -f compose.evolution.yaml --env-file .env.evolution up -d --wait
curl --fail http://127.0.0.1:4400/server/ok
```

O painel fica em [http://127.0.0.1:4400/manager/login](http://127.0.0.1:4400/manager/login). Use a chave `EVOLUTION_GLOBAL_API_KEY` no painel. As operações da API exigem ativação de licença. [Instalação oficial com Docker](https://github.com/evolution-foundation/evolution-go/blob/main/docs/wiki/fundamentos/installation.md) · [Ativação da licença](https://github.com/evolution-foundation/evolution-go#license-activation).

Para parar os serviços, use `docker compose -f compose.evolution.yaml --env-file .env.evolution stop`.

#### Webhook do Evolution GO

O Compose habilita o webhook de diagnóstico. O Evolution GO acessa o Nuxt pelo nome `nuxt` na rede compartilhada.

Depois de ativar a licença no painel, selecione ou crie uma instância de teste. Com o token dessa instância em `EVOLUTION_INSTANCE_TOKEN`, configure a URL do webhook e a assinatura `MESSAGE` ao conectar:

```sh
curl --fail-with-body http://127.0.0.1:4400/instance/connect \
  -H "apikey: ${EVOLUTION_INSTANCE_TOKEN:?Defina o token da instância de teste}" \
  -H 'Content-Type: application/json' \
  --data '{"webhookUrl":"http://nuxt:3000/api/v1/webhooks/evolution","subscribe":["MESSAGE"]}'
```

Conclua o pareamento pelo painel se for necessário e envie uma mensagem para um grupo de teste do qual o número pareado participa. O Nuxt responde `200` com `{"received":true}`. A saída de `docker compose logs -f nuxt` mostra uma linha `[Evolution GO]` por entrega, com credenciais como `instanceToken` ocultas. Se reiniciar o Evolution GO, reconecte a instância pelo painel para retomar as entregas. [Guia oficial de webhooks](https://github.com/evolution-foundation/evolution-go/blob/0.7.3/docs/wiki/recursos-avancados/events-system.md#webhook).

Também é possível verificar a rota localmente com um evento fictício:

```sh
curl --fail-with-body http://127.0.0.1:3000/api/v1/webhooks/evolution \
  -H 'Content-Type: application/json' \
  --data '{"event":"Message","instanceName":"astolfo-teste","instanceToken":"ficticio","data":{"Message":{"conversation":"Olá, Astolfo!"}}}'
```
