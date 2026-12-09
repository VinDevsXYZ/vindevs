# Use Linux-Based Bun image as base.
# (The Go VinDB accelerator sidecar was removed 2026-07-03, all VinDB reads
# are served in-process by the Bun runtime.)
FROM oven/bun:latest

# Install OpenSSL (needed for Prisma/Mongo), curl for container health checks,
# and gosu so the entrypoint can repair mounted storage ownership before
# dropping to the non-root runtime user.
RUN apt-get update -y && apt-get install -y openssl curl gosu && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Copy lockfiles/package manifests first for better layer caching
COPY package*.json bun.lockb* ./

# Install dependencies via Bun using the committed lockfile.
RUN bun install --frozen-lockfile
RUN bunx playwright install --with-deps chromium

# Copy source
COPY . .
RUN bunx prisma generate

# Build the Next.js Developer OS frontend
RUN cd apps/web && bun install --frozen-lockfile && bun run build

# Runtime defaults
ENV NODE_ENV=production
ENV PRISMA_SKIP_GENERATE=1
ENV PRISMA_SKIP_DB_PUSH=1
VOLUME ["/var/lib/astralbot"]

# Entrypoint handles optional db push + app start.
RUN chmod +x ./docker-entrypoint.sh

# The entrypoint starts as root only long enough to chown mounted storage paths,
# then re-execs itself as the non-root Bun user.
RUN mkdir -p /var/lib/astralbot && chown -R bun:bun /app /var/lib/astralbot
USER root

# Liveness probe: the web tier serves /robots.txt cheaply once it is up.
# Generous start-period covers Discord boot and warmup.
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT:-3000}/robots.txt" || exit 1

EXPOSE 3000 8000
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["bun", "scripts/start-globalhost.mjs", "--discord"]
