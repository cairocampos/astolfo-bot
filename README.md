# astolfo-bot

Bot de whatsapp para animar o grupo

## Desenvolvimento

Use Node.js 26. Com o nvm, `nvm install` lê a versão do `.nvmrc` e a ativa no terminal atual.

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

## Piloto de adedonha no Docker

Com o `.env.development` configurado, gere as credenciais locais do piloto. O Git ignora `.env.pilot`.

```sh
(
  umask 077
  set -C
  printf 'EVOLUTION_GLOBAL_API_KEY=%s\nEVOLUTION_INSTANCE_TOKEN=%s\nEVOLUTION_POSTGRES_PASSWORD=%s\nWHATSAPP_PILOT_GROUP_JID=\nWHATSAPP_BOT_JIDS=\n' \
    "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > .env.pilot
)

docker compose --env-file .env.pilot -f compose.yaml -f compose.pilot.yaml up -d --build --wait
```

O Compose roda o Astolfo em [127.0.0.1:3300](http://127.0.0.1:3300) e o Evolution GO 0.7.3 em [127.0.0.1:4400](http://127.0.0.1:4400/manager/login). O Evolution tem um volume PostgreSQL próprio para a instância, a licença e a sessão do WhatsApp. Use `ASTOLFO_PORT` e `EVOLUTION_PORT` no `.env.pilot` se precisar mudar as portas no host.

### Ativar e parear o número

1. Abra o [Evolution Manager](http://127.0.0.1:4400/manager/login), entre com a URL local do Evolution e a `EVOLUTION_GLOBAL_API_KEY` do `.env.pilot` e conclua a ativação da licença. [Documentação do Evolution GO](https://github.com/evolution-foundation/evolution-go/blob/0.7.3/README.md#license-activation)
2. Crie a instância `astolfo` com a `EVOLUTION_INSTANCE_TOKEN` do `.env.pilot`. Configure o webhook da instância como `http://astolfo:3000/api/v1/evolution/webhook` e selecione o evento `MESSAGE`. Use o endereço interno do Compose para o webhook.
3. Pelo Manager, pareie o número dedicado com o QR code em **Aparelhos conectados** no WhatsApp. Adicione esse número ao grupo do piloto.

Se preferir criar e configurar a instância pela API após ativar a licença, execute os comandos abaixo uma vez e volte ao Manager para escanear o QR code.

```sh
(
  . ./.env.pilot
  evolution_url="http://127.0.0.1:${EVOLUTION_PORT:-4400}"

  curl -fsS -o /dev/null "$evolution_url/instance/create" \
    -H "apikey: $EVOLUTION_GLOBAL_API_KEY" -H 'Content-Type: application/json' \
    --data "{\"name\":\"astolfo\",\"token\":\"$EVOLUTION_INSTANCE_TOKEN\"}" &&
    curl -fsS -o /dev/null "$evolution_url/instance/connect" \
      -H "apikey: $EVOLUTION_INSTANCE_TOKEN" -H 'Content-Type: application/json' \
      --data '{"webhookUrl":"http://astolfo:3000/api/v1/evolution/webhook","subscribe":["MESSAGE"]}'
)
```

### Liberar o grupo e rodar o piloto

Liste os grupos da instância com a API do Evolution.

```sh
(
  . ./.env.pilot
  curl -fsS "http://127.0.0.1:${EVOLUTION_PORT:-4400}/group/list" \
    -H "apikey: $EVOLUTION_INSTANCE_TOKEN"
)
```

Copie o `JID` do grupo escolhido para `WHATSAPP_PILOT_GROUP_JID`. Em `WHATSAPP_BOT_JIDS`, coloque o JID do número do Astolfo (DDI e número, seguido de `@s.whatsapp.net`) e, quando disponível em `Participants`, o `LID` correspondente ao mesmo número. Separe os dois com vírgula. O WhatsApp pode usar qualquer um deles na menção.

Depois de editar `.env.pilot`, aplique a configuração com `docker compose --env-file .env.pilot -f compose.yaml -f compose.pilot.yaml up -d --wait astolfo`.

No grupo, selecione o Astolfo na lista de menções e mande `@Astolfo, vamos jogar adedonha?`. Ele deve responder uma vez com o tema e a letra sorteados. Nos primeiros cinco minutos após essa mensagem, conte as pessoas distintas que deram uma resposta do tema com a letra sorteada, excluindo quem chamou o bot. O critério do piloto é duas pessoas após um só convite. Registre a contagem e se houve um segundo convite na [issue #13](https://github.com/cairocampos/astolfo-bot/issues/13).
