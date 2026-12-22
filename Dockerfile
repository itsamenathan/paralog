# The Vite+ toolchain image; vp fetches the Node.js version named in .node-version.
FROM ghcr.io/voidzero-dev/vite-plus:1.11.1 AS toolchain
WORKDIR /app
COPY --chown=vp:vp package.json pnpm-lock.yaml pnpm-workspace.yaml .node-version ./
RUN vp env install

FROM toolchain AS builder
RUN vp install --frozen-lockfile
COPY --chown=vp:vp . .
# Shown in the UI as the version; .git is not in the build context.
ARG PARALOG_BUILD_SHA=""
ARG PARALOG_BUILD_DATE=""
ENV PARALOG_BUILD_SHA=$PARALOG_BUILD_SHA PARALOG_BUILD_DATE=$PARALOG_BUILD_DATE
RUN vp build
# The exact Node.js the packages were installed for, to run them with.
RUN cp "$(vp env which node | head -1)" /tmp/node

# Only what the server loads at run time. The client's libraries are already inside dist/client.
FROM toolchain AS deps
RUN vp install --frozen-lockfile --prod

FROM debian:bookworm-slim AS runner
WORKDIR /app
# Node.js links against libatomic, which the slim image does not have.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libatomic1 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV PARALOG_DATA_DIR=/data
# User 1001 owns the files in existing /data volumes.
RUN groupadd --gid 1001 nodejs && useradd --uid 1001 --gid nodejs --create-home paralog
COPY --from=builder /tmp/node /usr/local/bin/node
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/package.json ./package.json
# The Import command: `node import.mjs <folder>`.
RUN echo 'import "./dist/server/import.js";' > import.mjs && mkdir /data && chown paralog:nodejs /data
USER paralog
EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "dist/server/main.js"]
