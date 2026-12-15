# DormShare production image (#270). Build from the repo root:
#   docker build -t dormshare .
# Express serves the API and the built frontend from one container. Secrets are never
# copied in or passed as build arguments; they come from the server's env file at runtime.

# 1. Build the Vite frontend. options.js imports ../../../shared, so keep the repo layout.
FROM node:22-slim AS frontend
WORKDIR /app/front-end
COPY front-end/package.json front-end/package-lock.json ./
RUN npm ci
COPY shared/ /app/shared/
COPY front-end/ ./
RUN npm run build

# 2. Install backend production dependencies only.
FROM node:22-slim AS backend-deps
WORKDIR /app/back-end
COPY back-end/package.json back-end/package-lock.json ./
RUN npm ci --omit=dev

# 3. Runtime image. app.js resolves ../front-end/dist and ../front-end/public/listing-images
#    relative to back-end/, so the same folders are kept here.
FROM node:22-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001
WORKDIR /app
COPY --from=backend-deps /app/back-end/node_modules back-end/node_modules
COPY back-end/ back-end/
COPY shared/ shared/
COPY --from=frontend /app/front-end/dist front-end/dist
COPY front-end/public/listing-images/ front-end/public/listing-images/
# Listing photos (#290) live on the host, mounted here by docker-compose.yml.
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "back-end/server.js"]
