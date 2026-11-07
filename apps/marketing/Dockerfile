FROM node:22-bookworm-slim

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/marketing/package.json apps/marketing/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/llm/package.json packages/llm/
COPY packages/mcp/package.json packages/mcp/
COPY packages/outputs/package.json packages/outputs/
COPY packages/sources/package.json packages/sources/
RUN pnpm install --frozen-lockfile

COPY . .
ARG APP_URL
RUN pnpm --filter @openlisten/marketing build

ENV NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "--filter", "@openlisten/marketing", "start"]
