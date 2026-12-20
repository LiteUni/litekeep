# syntax=docker/dockerfile:1.19

ARG NODE_VERSION=26

################# Monolith Builder ##############
FROM rust:1-bookworm AS monolith_builder

ARG MONOLITH_VERSION=2.11.7

RUN apt-get update \
    && apt-get install --no-install-recommends -y \
        libssl-dev \
        pkg-config \
    && rm -rf /var/lib/apt/lists/* \
    && cargo install monolith --version "${MONOLITH_VERSION}" --locked

################# Base Builder ##############
FROM node:${NODE_VERSION}-slim AS base

WORKDIR /app
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN npm install -g pnpm@12

RUN apt-get update \
    && apt-get install --no-install-recommends -y \
        make \
        g++ \
        python3 \
        python3-pip \
    && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.node.json tsconfig.json ./
COPY apps/cli/package.json ./apps/cli/
COPY apps/mcp/package.json ./apps/mcp/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
COPY apps/workers/package.json ./apps/workers/
COPY packages/core/package.json ./packages/core/
COPY packages/db/package.json ./packages/db/
COPY packages/open-api/package.json ./packages/open-api/
COPY packages/plugins/package.json ./packages/plugins/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/shared/package.json ./packages/shared/
COPY ./patches ./patches

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN pnpm install --frozen-lockfile

ENV pnpm_config_verify_deps_before_run=error

################# Prod dependencies ##############
# Both apps bundle workspace packages into dist/, so external dependencies of
# bundled workspace packages (e.g. better-sqlite3, sharp) must be hoisted.
FROM base AS server_deps

RUN CI=true pnpm deploy --node-linker=hoisted --legacy --filter @liteuni/litekeep-server --prod /prod/server \
    && rm -rf /prod/server/src /prod/server/test

FROM base AS workers_deps

RUN CI=true pnpm deploy --node-linker=hoisted --legacy --filter @liteuni/litekeep-workers --prod /prod/workers

################# Server packages ##############
FROM base AS server_packages

COPY packages/shared ./packages/shared
COPY packages/db ./packages/db
COPY packages/plugins ./packages/plugins
COPY packages/core ./packages/core

################# DB Migrations Builder ##############
FROM base AS db_migrations_builder

COPY packages/shared ./packages/shared
COPY packages/db ./packages/db

RUN cd packages/db && \
    pnpm exec tsdown --out-dir /db_migrations && \
    cp -R drizzle /db_migrations/ && \
    sqlite_dir=$(node -p "require('path').dirname(require.resolve('better-sqlite3/package.json'))") && \
    mkdir -p /db_migrations/node_modules/better-sqlite3 && \
    cp "$sqlite_dir/package.json" /db_migrations/node_modules/better-sqlite3/ && \
    for d in lib prebuilds build; do \
      if [ -e "$sqlite_dir/$d" ]; then cp -R "$sqlite_dir/$d" /db_migrations/node_modules/better-sqlite3/; fi; \
    done

################# SDK Builder ##############
FROM base AS sdk_builder

COPY packages/shared ./packages/shared
COPY packages/open-api ./packages/open-api
COPY packages/sdk ./packages/sdk

RUN (cd packages/sdk && pnpm build)

################# Server Builder ##############
FROM server_packages AS server_builder

COPY apps/server ./apps/server

RUN (cd apps/server && pnpm build)

################# Web Builder ##############
FROM base AS web_builder

COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

RUN (cd apps/web && pnpm build)

################# Workers Builder ##############
FROM server_packages AS workers_builder

COPY apps/workers ./apps/workers

RUN (cd apps/workers && pnpm build)

################# CLI Builder ##############
FROM sdk_builder AS cli_builder

COPY apps/cli ./apps/cli

RUN (cd apps/cli && pnpm build)

################# MCP Builder ##############
FROM sdk_builder AS mcp_builder

COPY apps/mcp ./apps/mcp

RUN (cd apps/mcp && pnpm build)

################# All-in-one builder ##############
FROM node:${NODE_VERSION}-slim AS aio_builder
LABEL org.opencontainers.image.source="https://github.com/LiteUni/litekeep"
WORKDIR /app

# Drop unused package managers so vulnerability scanners don't flag them.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV PORT=3000
ENV BACKEND_PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV WEB_DIST_DIR="/app/apps/web/dist"
EXPOSE 3000

RUN apt-get update \
    && apt-get install --no-install-recommends -y \
        ca-certificates \
        curl \
        ffmpeg \
        fonts-urw-base35 \
        libjemalloc2 \
        poppler-data \
        poppler-utils \
        wget \
        xz-utils \
    && ln -s "$(dpkg -L libjemalloc2 | grep '/libjemalloc.so.2$')" /usr/local/lib/libjemalloc.so.2 \
    && rm -rf /var/lib/apt/lists/*

ARG S6_OVERLAY_VERSION=3.2.1.0
ARG S6_OVERLAY_NOARCH_SHA256=42e038a9a00fc0fef70bf0bc42f625a9c14f8ecdfe77d4ad93281edf717e10c5
ARG S6_OVERLAY_X86_64_SHA256=8bcbc2cada58426f976b159dcc4e06cbb1454d5f39252b3bb0c778ccf71c9435
ARG S6_OVERLAY_AARCH64_SHA256=c8fd6b1f0380d399422fc986a1e6799f6a287e2cfa24813ad0b6a4fb4fa755cc
ARG TARGETARCH

RUN case ${TARGETARCH} in \
            "amd64")  S6_ARCH=x86_64;  S6_ARCH_SHA256=${S6_OVERLAY_X86_64_SHA256}  ;; \
            "arm64")  S6_ARCH=aarch64; S6_ARCH_SHA256=${S6_OVERLAY_AARCH64_SHA256} ;; \
            *) echo "Unsupported arch: ${TARGETARCH}" && exit 1 ;; \
        esac \
    && S6_URL=https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION} \
    && wget -q "${S6_URL}/s6-overlay-noarch.tar.xz" -O /tmp/s6-overlay-noarch.tar.xz \
    && echo "${S6_OVERLAY_NOARCH_SHA256}  /tmp/s6-overlay-noarch.tar.xz" | sha256sum -c - \
    && wget -q "${S6_URL}/s6-overlay-${S6_ARCH}.tar.xz" -O /tmp/s6-overlay-${S6_ARCH}.tar.xz \
    && echo "${S6_ARCH_SHA256}  /tmp/s6-overlay-${S6_ARCH}.tar.xz" | sha256sum -c - \
    && tar -C / -Jxpf /tmp/s6-overlay-noarch.tar.xz \
    && tar -C / -Jxpf /tmp/s6-overlay-${S6_ARCH}.tar.xz \
    && rm -f /tmp/s6-overlay-noarch.tar.xz /tmp/s6-overlay-${S6_ARCH}.tar.xz

# Bake /run ownership so no_new_privs and runAsNonRoot containers can run s6-overlay.
RUN chown node:node /run

RUN echo "--js-runtimes node" > /etc/yt-dlp.conf

ARG YTDLP_VERSION=2026.10.26
ARG YTDLP_LINUX_SHA256=767ba9dce7052aa196f8b12652f433d76de128ba168966fa84b6394d5e6c6795
ARG YTDLP_LINUX_AARCH64_SHA256=e87e9533e89fe5889abaa21f5114dfe7756d6aa6219b83551add04d48b18e483
RUN case ${TARGETARCH} in \
        "amd64")  YTDLP_FILE=yt-dlp_linux;         YTDLP_SHA256=${YTDLP_LINUX_SHA256} ;; \
        "arm64")  YTDLP_FILE=yt-dlp_linux_aarch64; YTDLP_SHA256=${YTDLP_LINUX_AARCH64_SHA256} ;; \
        *) echo "Unsupported arch: ${TARGETARCH}" && exit 1 ;; \
    esac \
    && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${YTDLP_FILE} -o /usr/local/bin/yt-dlp \
    && echo "${YTDLP_SHA256}  /usr/local/bin/yt-dlp" | sha256sum -c - \
    && chmod +x /usr/local/bin/yt-dlp

COPY --link --from=monolith_builder /usr/local/cargo/bin/monolith /usr/local/bin/monolith

COPY --link --chmod=755 ./docker/root/etc/s6-overlay /etc/s6-overlay

ENV NODE_ENV=production
ENV MALLOC_ARENA_MAX=2

COPY --link --from=db_migrations_builder /db_migrations /db_migrations

######################
# Prepare the workers app
######################
COPY --link --from=workers_deps /prod/workers /app/apps/workers
COPY --link --from=workers_builder /app/apps/workers/dist /app/apps/workers/dist

######################
# Prepare the server and web static assets
######################
COPY --link --from=server_deps /prod/server /app/apps/server
COPY --link --from=server_builder --chown=1000:1000 /app/apps/server/dist /app/apps/server/dist
COPY --link --from=web_builder --chown=1000:1000 /app/apps/web/dist /app/apps/web/dist

RUN chown root:root /app

ARG SERVER_VERSION=nightly
ENV SERVER_VERSION=${SERVER_VERSION}

ENTRYPOINT ["/init"]

################# The AIO ##############
FROM aio_builder AS aio

RUN touch /etc/s6-overlay/s6-rc.d/user/contents.d/init-db-migration \
    /etc/s6-overlay/s6-rc.d/user/contents.d/svc-web \
    /etc/s6-overlay/s6-rc.d/user/contents.d/svc-workers

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 CMD wget --no-verbose --tries=1 --spider "http://127.0.0.1:${BACKEND_PORT:-${PORT:-3000}}/api/health" || exit 1

################# The web/server container ##############
FROM aio_builder AS web

RUN touch /etc/s6-overlay/s6-rc.d/user/contents.d/init-db-migration \
    /etc/s6-overlay/s6-rc.d/user/contents.d/svc-web
ENV USING_LEGACY_SEPARATE_CONTAINERS=true

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 CMD wget --no-verbose --tries=1 --spider "http://127.0.0.1:${BACKEND_PORT:-${PORT:-3000}}/api/health" || exit 1

################# The workers container ##############
FROM aio_builder AS workers

RUN rm /etc/s6-overlay/s6-rc.d/svc-workers/dependencies.d/init-db-migration \
    && touch /etc/s6-overlay/s6-rc.d/user/contents.d/svc-workers
ENV USING_LEGACY_SEPARATE_CONTAINERS=true

################# The cli ##############
FROM node:${NODE_VERSION}-slim AS cli
LABEL org.opencontainers.image.source="https://github.com/LiteUni/litekeep"
WORKDIR /app

RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --link --from=cli_builder /app/apps/cli/dist/index.mjs apps/cli/index.mjs

WORKDIR /app/apps/cli

ARG SERVER_VERSION=nightly
ENV SERVER_VERSION=${SERVER_VERSION}

ENTRYPOINT ["node", "index.mjs"]

################# MCP server ##############
FROM node:${NODE_VERSION}-slim AS mcp
LABEL org.opencontainers.image.source="https://github.com/LiteUni/litekeep"
WORKDIR /app

RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --link --from=mcp_builder /app/apps/mcp/dist/index.js apps/mcp/index.js

WORKDIR /app/apps/mcp

ENTRYPOINT ["node", "index.js"]
