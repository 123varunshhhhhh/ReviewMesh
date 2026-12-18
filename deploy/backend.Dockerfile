FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV HUSKY=0
RUN npm install --global pnpm@12.29.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig*.json ./
COPY apps ./apps
COPY packages ./packages
RUN pnpm install --frozen-lockfile
RUN pnpm -r --workspace-concurrency=1 --filter '@reviewmesh/api...' --filter '@reviewmesh/worker...' build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production REVIEWMESH_STATIC_REVIEW_ONLY=true
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
