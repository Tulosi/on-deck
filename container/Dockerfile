# On Deck, self-hosted. Build from the repository root:
#   docker build -f container/Dockerfile -t on-deck .
# Works on amd64 (Intel/AMD NAS, old PCs) and arm64 (Raspberry Pi, some Synology models).

# 1. Build the app (the self-host target).
FROM node:22-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The build number, date and commit shown in Settings (there is no git history in here). The release build passes them;
# a plain build shows no number.
ARG ONDECK_BUILD=
ARG ONDECK_BUILD_DATE=
ARG ONDECK_SHA=
RUN ONDECK_BUILD=$ONDECK_BUILD ONDECK_BUILD_DATE=$ONDECK_BUILD_DATE ONDECK_SHA=$ONDECK_SHA npm run build:selfhost

# 2. The server: Deno, the Edge Function sources, and the built app.
FROM denoland/deno:2.9.8
ARG ONDECK_VERSION=dev
ENV ONDECK_VERSION=$ONDECK_VERSION PORT=8080 DATA_DIR=/data WEB_DIR=/app/web FUNCTIONS_DIR=/app/supabase/functions
WORKDIR /app
COPY supabase/functions ./supabase/functions
COPY container ./container
# The app's data-layer types, which the container's data driver is checked against.
COPY src/lib/data/types.ts ./src/lib/data/types.ts
COPY --from=web /src/dist-selfhost ./web
# Download the functions' npm packages now, so the container starts (and runs) without needing them fetched later.
RUN deno cache container/server.ts supabase/functions/*/index.ts && mkdir -p /data && chown deno:deno /data
# `docker exec on-deck ondeck users | reset <email> | enable <email>`: recovery from the server's shell (container/cli.ts).
RUN printf '#!/bin/sh\nexec deno run --allow-read --allow-write=/data --allow-env --allow-sys /app/container/cli.ts "$@"\n' > /usr/local/bin/ondeck && chmod +x /usr/local/bin/ondeck
VOLUME /data
EXPOSE 8080
USER deno
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["deno", "eval", "--allow-net=127.0.0.1", "fetch('http://127.0.0.1:8080/healthz').then(r => Deno.exit(r.ok ? 0 : 1)).catch(() => Deno.exit(1))"]
# Reads anywhere (the app and its cached packages), writes only to the data volume.
CMD ["deno", "run", "--allow-net", "--allow-env", "--allow-read", "--allow-write=/data", "--allow-sys", "container/server.ts"]
