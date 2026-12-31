FROM node:26.15.1-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN HUSKY=0 npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:26.15.1-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV NITRO_HOST=0.0.0.0
COPY --from=build --chown=node:node /app/.output ./.output
USER node
CMD ["node", ".output/server/index.mjs"]
