# API server image. Built from the repository root:
#
#   docker build -f server/Dockerfile .
#
# The context is the repo, not server/, so database/migrations can be copied
# in. Migrations used to live outside this build context, which is why compose
# had no migrate service — a service that parsed and failed on first run.
#
# Qualified by the CI "Container images" job; see docs/deployment.md for limits.

FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY server/package.json server/package-lock.json ./
RUN npm ci

COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/scripts ./scripts
COPY server/migrations ./migrations
COPY database/migrations ./database/migrations
COPY server/assets ./assets
RUN npm run build && npx tsc -p scripts/tsconfig.migrate.json

# Use the official PostgreSQL 16 client and its matching libpq on Bookworm.
# This avoids a second package repository and a network key bootstrap.
FROM postgres:16-bookworm AS pgclient
RUN cp -L /usr/lib/*/libpq.so.5 /tmp/libpq.so.5

# --- runtime ----------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

# pg_dump / psql for backup.sh and the migrate grant step.
# age so BACKUP_AGE_RECIPIENT can actually encrypt.
# qpdf (Apache-2.0) so an encrypted official blank can be decrypted for a fill
# request; without it the route refuses with decryption-unavailable rather than
# writing a broken file. Checked by `npm run check:document-tools`.
# Match the Compose server's major version: pg_dump 15 cannot dump Postgres 16.
COPY --from=pgclient /usr/lib/postgresql/16/bin/psql /usr/lib/postgresql/16/bin/pg_dump /usr/lib/postgresql/16/bin/pg_restore /usr/local/bin/
COPY --from=pgclient /tmp/libpq.so.5 /usr/local/lib/
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl libreadline8 libldap-2.5-0 libgssapi-krb5-2 liblz4-1 libzstd1 \
    age poppler-utils tesseract-ocr qpdf \
    tesseract-ocr-eng tesseract-ocr-fra tesseract-ocr-spa tesseract-ocr-por \
    tesseract-ocr-chi-sim tesseract-ocr-jpn tesseract-ocr-ita \
 && ldconfig && psql --version && pg_dump --version && pg_restore --version \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ARG APP_VERSION=unknown
ENV APP_VERSION=$APP_VERSION
WORKDIR /app

COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/database ./database
COPY --from=build /app/assets ./assets
COPY server/scripts/docker-migrate.sh ./scripts/docker-migrate.sh

# A checkout made with umask 077 can leave root-only files after COPY.
# Let the runtime group read the shipped files without making it their owner.
RUN chgrp -R node ./package.json ./scripts ./migrations ./database ./assets \
 && chmod -R g=rX ./package.json ./scripts ./migrations ./database ./assets \
 && chmod +x ./scripts/backup.sh ./scripts/restore.sh ./scripts/restore-drill.sh ./scripts/docker-migrate.sh \
 && mkdir -p /var/backups/gptdoc \
 && chown node:node /var/backups/gptdoc

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
