FROM node:22.21.1-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/weather/package.json packages/weather/
COPY services/backend/package.json services/backend/
RUN pnpm install --frozen-lockfile --filter "@skyback/backend..."
COPY packages ./packages
COPY services/backend ./services/backend
COPY db ./db
WORKDIR /app/services/backend
ENV NODE_ENV=production
CMD ["sh", "-c", "node --import tsx src/migrate.ts && exec node --import tsx src/index.ts"]
