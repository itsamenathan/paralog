FROM node:26.5.0-bookworm-slim AS base
WORKDIR /app

FROM base AS deps
COPY package*.json ./
RUN npm ci

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Shown in the UI as the version; .git is not in the build context.
ARG PARALOG_BUILD_SHA=""
ARG PARALOG_BUILD_DATE=""
ENV PARALOG_BUILD_SHA=$PARALOG_BUILD_SHA PARALOG_BUILD_DATE=$PARALOG_BUILD_DATE
RUN npm run build
# The Import command, bundled to run on plain Node beside the server.
RUN node scripts/build-import.mjs /app/import.mjs

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV PARALOG_DATA_DIR=/data
RUN groupadd --gid 1001 nodejs && useradd --uid 1001 --gid nodejs --create-home nextjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/import.mjs ./import.mjs
RUN mkdir /data && chown nextjs:nodejs /data
USER nextjs
EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "server.js"]
