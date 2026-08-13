# API server image.
#
# ⚠️ THIS IMAGE HAS NEVER BEEN BUILT. There was no container runtime available,
# so `docker build` has not run once. Expect to fix something the first time.
#
# What WAS verified, natively, so the banner is not blanket hand-waving:
#
#   * `npm run build` produces dist/index.js — the path CMD depends on.
#   * `node dist/index.js` boots the compiled server under NODE_ENV=production,
#     and /ready answers 200.
#   * The HEALTHCHECK command below was run verbatim and exits 0 against a
#     healthy server.
#
# What was NOT: that these layers assemble, that the base image has what the
# RUN lines need, that postgresql-client-15 is the right package name for this
# base, or that the non-root user can read what it must.
#
# First person to build it: delete this banner and record what was wrong.

# Pinned to a digest-able major rather than :latest. A base image that moves
# under you is how a build that passed on Monday fails on Tuesday for reasons
# nobody changed.
FROM node:22-bookworm-slim AS build

WORKDIR /app

# Dependencies first, so a source-only change does not re-resolve the tree.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# --- runtime ----------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

# Postgres client tools: backup.sh and restore.sh shell out to pg_dump and
# psql, and the scheduled backup is supposed to run somewhere. An image without
# them turns "backups are configured" into a runtime failure at 02:00.
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-15 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY migrations ./migrations
COPY scripts ./scripts

# Non-root. The node image ships a `node` user; using it means a container
# escape does not start as root, and it costs nothing.
USER node

EXPOSE 8080

# Readiness, not liveness: /health answers while the database is unreachable by
# design, so a healthcheck on it would report a container that cannot serve a
# chart as healthy. See the comments on both endpoints in src/app.ts.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# No npm in the entrypoint. npm forwards signals poorly, so SIGTERM would not
# reach the drain logic in src/index.ts and every deploy would sever in-flight
# requests — which on this API means a half-written clinical record.
CMD ["node", "dist/index.js"]
