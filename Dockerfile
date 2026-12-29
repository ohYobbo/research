# Multi-stage Dockerfile for Google Cloud Run (Next.js standalone + Node 22)

FROM node:22-slim AS deps
WORKDIR /app

COPY package.json package-lock.json ./
# 强制走官方 npm 源，避免 lockfile 中残留镜像源在海外构建机超时或不稳定
RUN npm_config_registry=https://registry.npmjs.org/ \
    npm_config_replace_registry_host=always \
    npm ci

FROM node:22-slim AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# 可选构建期变量（Cloud Run 仅配运行时环境变量也可正常工作）
ARG NEXT_PUBLIC_FIREBASE_API_KEY
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID
ARG NEXT_PUBLIC_FIREBASE_APP_ID
ARG NEXT_PUBLIC_FIREBASE_DATABASE_ID
ENV NEXT_PUBLIC_FIREBASE_API_KEY=${NEXT_PUBLIC_FIREBASE_API_KEY}
ENV NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=${NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN}
ENV NEXT_PUBLIC_FIREBASE_PROJECT_ID=${NEXT_PUBLIC_FIREBASE_PROJECT_ID}
ENV NEXT_PUBLIC_FIREBASE_APP_ID=${NEXT_PUBLIC_FIREBASE_APP_ID}
ENV NEXT_PUBLIC_FIREBASE_DATABASE_ID=${NEXT_PUBLIC_FIREBASE_DATABASE_ID}
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=8080

COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
# 显式拷贝运行时 fs 读取的资源目录（skills 与 PDF 中文字体子集）
COPY --from=builder --chown=node:node /app/skills ./skills
COPY --from=builder --chown=node:node /app/src/lib/export/assets/fonts ./src/lib/export/assets/fonts
# 兜底拷贝 Node 22 module-sync 条件导出所需的 lru-cache dist（firebase-admin/auth 依赖）
COPY --from=builder --chown=node:node /app/node_modules/lru-memoizer/node_modules/lru-cache/dist ./node_modules/lru-memoizer/node_modules/lru-cache/dist
COPY --from=builder --chown=node:node /app/node_modules/jwks-rsa/node_modules/lru-cache/dist ./node_modules/jwks-rsa/node_modules/lru-cache/dist

USER node
EXPOSE 8080

CMD ["node", "server.js"]
