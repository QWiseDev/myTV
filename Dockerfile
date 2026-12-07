# syntax=docker/dockerfile:1

# ---- 第 1 阶段：依赖安装与项目构建 ----
# Node 24 为当前 Active LTS，与 @types/node@24 对齐；Node 20 已于 2026-04 EOL
FROM node:24-alpine AS builder
ARG TARGETARCH

ENV PNPM_HOME=/pnpm \
    PATH="/pnpm:$PATH" \
    NEXT_TELEMETRY_DISABLED=1 \
    HUSKY=0

# corepack 依据 package.json 的 packageManager 字段固定 pnpm 版本，避免漂移
RUN corepack enable

WORKDIR /app

# 仅复制依赖清单，最大化依赖层缓存命中
COPY package.json pnpm-lock.yaml ./

# 复用 BuildKit pnpm store 缓存加速重复构建；保留 sharp 等生产运行时可选平台包
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store

# 复制源码（测试、文档、非必需脚本与环境文件已由 .dockerignore 排除）
COPY . .

# 按目标架构隔离 .next/cache，复用增量编译产物
RUN --mount=type=cache,id=nextjs-${TARGETARCH},target=/app/.next/cache \
    pnpm run build

# ---- 第 2 阶段：生成精简运行时镜像 ----
FROM node:24-alpine AS runner

# 创建非 root 运行用户，并移除生产运行时不需要的 npm/corepack（减小体积与潜在 CVE 暴露面）
RUN addgroup -g 1001 -S nodejs \
    && adduser -u 1001 -S nextjs -G nodejs \
    && rm -rf /usr/local/lib/node_modules/npm \
              /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm \
              /usr/local/bin/npx \
              /usr/local/bin/corepack

WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000

# 复制 standalone 输出与运行时必需文件
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/scripts/generate-manifest.js ./scripts/generate-manifest.js
COPY --from=builder --chown=nextjs:nodejs /app/start.js ./start.js
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

# 使用 Alpine 自带轻量 wget 探活 /login，避免拉起 V8 进程及消耗外部存储配额
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -q -T 4 -O /dev/null "http://127.0.0.1:${PORT:-3000}/login" || exit 1

# 使用自定义启动脚本：先动态生成 manifest.json，再启动 standalone 服务器与内置定时任务
CMD ["node", "start.js"]
