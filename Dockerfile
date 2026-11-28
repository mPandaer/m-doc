# syntax=docker/dockerfile:1

# Build stage: install every dependency, build the client and server, then drop
# dev dependencies from node_modules.
FROM node:22-bookworm-slim AS build
WORKDIR /app
# pnpm 12 needs pnpm-workspace.yaml for `allowBuilds`, so pin the same pnpm
# version used locally and copy the workspace file with the lockfile.
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod

# Runtime stage: production dependencies and build output only.
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data
# The base image already provides the non-root "node" account with UID/GID
# 1000, matching docker-compose.yml `user: "1000:1000"` and the ownership the
# bind-mounted ./data directory needs on the host.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 8080
CMD ["node", "dist/server/index.js"]
