# astolfo-bot

Bot de whatsapp para animar o grupo

## Desenvolvimento

Use Node.js 22.22.3 ou superior na linha 22, Node.js 24.15.0 ou superior na linha 24, ou Node.js 26 ou superior.

```sh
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

Inicie o PostgreSQL 19.0 com `docker compose up -d --wait`. O banco `astolfo_bot` fica disponível em `127.0.0.1:5432` com o usuário `astolfo` e a senha do `.env.development`. Use `docker compose stop` para parar o serviço. Os dados ficam no volume `postgres_data`.

Quando `DATABASE_URL` está definida, a aplicação usa essa URL em vez de `PGHOST` e das variáveis `POSTGRES_*`. Para o Preview da Vercel, use a URL fornecida pela Neon. O `pg` ativa SSL com verificação do certificado por padrão para a URL e respeita os parâmetros SSL nela definidos. Em uma URL para PostgreSQL local sem TLS, use `sslmode=disable`.

`GET /api/v1/status` retorna `timestamp` em UTC, em formato ISO 8601, e `database` com `version`, `maxConnections` e `openConnections`. A contagem inclui todas as conexões de clientes abertas na instância, inclusive as ociosas.
