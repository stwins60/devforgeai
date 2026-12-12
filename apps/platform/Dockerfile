# DevForge web platform. Build from the repository root:  docker compose build platform
FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
COPY apps/vscode-extension/package.json apps/vscode-extension/
COPY apps/platform/package.json apps/platform/
RUN npm ci --ignore-scripts --no-audit --no-fund -w @devforge/core -w @devforge/platform --include-workspace-root
COPY packages/core packages/core
COPY apps/platform apps/platform
RUN npm run build -w @devforge/core && npm run build -w @devforge/platform

FROM node:22-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/apps/platform/.next/standalone ./
COPY --from=build /app/apps/platform/.next/static apps/platform/.next/static
COPY --from=build /app/apps/platform/migrations apps/platform/migrations
COPY --from=build /app/apps/platform/scripts/migrate.mjs apps/platform/scripts/migrate.mjs
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "node apps/platform/scripts/migrate.mjs && exec node apps/platform/server.js"]
