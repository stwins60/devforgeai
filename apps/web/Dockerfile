# DevForge dashboard image. Build from the repository root:  docker compose build
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
COPY apps/vscode-extension/package.json apps/vscode-extension/
RUN npm ci --ignore-scripts --no-audit --no-fund -w @devforge/core -w @devforge/web --include-workspace-root
COPY packages/core packages/core
COPY apps/web apps/web
RUN npm run build -w @devforge/core && npm run build -w @devforge/web

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
COPY apps/vscode-extension/package.json apps/vscode-extension/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund -w @devforge/core -w @devforge/web \
  && npm cache clean --force
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/apps/web/dist apps/web/dist
USER node
EXPOSE 4777
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.DEVFORGE_DASHBOARD_LISTEN_PORT||4777)+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/web/dist/src/container.js"]
