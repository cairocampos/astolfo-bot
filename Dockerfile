FROM node:26-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN HUSKY=0 npm ci

COPY . .
RUN npm run build

FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build --chown=node:node /app/.output/ ./
USER node
EXPOSE 3000
CMD ["node", "server/index.mjs"]
