# syntax=docker/dockerfile:1
# cryptoshi on one Fly.io machine: the Node server (Hono, serves the built web app, port 4747) and the Python
# engine (FastAPI via uvicorn, 127.0.0.1:8787, reachable only from inside the machine). deploy/start.sh runs both.
# Build context: the repo root. Every secret comes from Fly secrets at runtime; none is copied into the image.
ARG NODE_VERSION=24
ARG PYTHON_VERSION=3.13

FROM node:${NODE_VERSION}-slim AS node

# 1. The web build (Vite) needs the dev dependencies.
FROM node AS web
WORKDIR /src/idt/app
COPY idt/app/package.json idt/app/package-lock.json ./
RUN npm ci
COPY idt/app/ ./
RUN npm run build

# 2. Production node_modules only (tsx runs the TypeScript server).
FROM node AS node-deps
WORKDIR /src/idt/app
COPY idt/app/package.json idt/app/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 3. The engine's virtualenv, at the same path it is used from.
FROM python:${PYTHON_VERSION}-slim AS py-deps
RUN python -m venv /opt/venv
COPY idt/requirements.txt /tmp/requirements.txt
RUN /opt/venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt

# 4. Runtime: Python image plus the Node binary and npm (for `npm run demo:seed` / `db:migrate` over fly ssh).
FROM python:${PYTHON_VERSION}-slim
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && useradd --system --uid 10001 --home-dir /app --shell /usr/sbin/nologin cryptoshi

ENV NODE_ENV=production \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH=/opt/venv/bin:$PATH

COPY --from=py-deps /opt/venv /opt/venv
WORKDIR /app
COPY supabase/migrations ./supabase/migrations
COPY idt/requirements.txt ./idt/requirements.txt
COPY idt/idt ./idt/idt
COPY idt/scripts ./idt/scripts
COPY --from=node-deps /src/idt/app/node_modules ./idt/app/node_modules
COPY idt/app/package.json idt/app/package-lock.json idt/app/tsconfig.base.json ./idt/app/
COPY idt/app/server ./idt/app/server
COPY idt/app/shared ./idt/app/shared
COPY --from=web /src/idt/app/dist ./idt/app/dist
COPY deploy/start.sh ./deploy/start.sh

# Writable scratch only: the engine's SQLite fallback and the Node data dir. Neither is a volume, so the real
# records live in Supabase (DATABASE_URL) and the signing secrets in Fly secrets.
RUN mkdir -p idt/data idt/app/data \
 && chown -R cryptoshi idt/data idt/app/data \
 && chmod 0755 deploy/start.sh

USER cryptoshi
EXPOSE 4747
CMD ["/app/deploy/start.sh"]
