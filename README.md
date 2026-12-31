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

`npm test` gera o build de produção, verifica as respostas HTTP da Home e de uma rota inexistente e encerra o servidor de teste ao final.
