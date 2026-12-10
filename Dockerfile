# syntax=docker/dockerfile:1
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production \
    MODEL_CACHE_DIR=/app/data/models
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY data/docs ./data/docs
COPY public ./public
# Bake the models and the search index into the image so containers start offline.
RUN node dist/scripts/warmModels.js && node dist/src/ingest/buildIndex.js
RUN mkdir -p /app/runtime && chown -R node:node /app/runtime /app/data
USER node
EXPOSE 8000 8001
CMD ["node", "dist/src/server.js"]
