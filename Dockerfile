# ---- 第 1 阶段：安装依赖 ----
# Node 24 为当前 Active LTS，与 @types/node@24 对齐；Node 20 已于 2026-04 EOL
FROM node:24-alpine AS deps

# corepack 依据 package.json 的 packageManager 字段固定 pnpm@10.14.0，避免 pnpm@latest 漂移
RUN corepack enable

WORKDIR /app

# 仅复制依赖清单，提高构建缓存利用率
COPY package.json pnpm-lock.yaml ./

# 安装全部依赖（builder 阶段构建需要 dev 依赖），保留 sharp 等生产运行时可选平台包
RUN pnpm install --frozen-lockfile

# ---- 第 2 阶段：构建项目 ----
FROM node:24-alpine AS builder
RUN corepack enable
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
# 在构建阶段显式设置 DOCKER_ENV（预构建脚本依赖该标记）
ENV DOCKER_ENV=true

COPY package.json pnpm-lock.yaml ./
# 依赖已在 deps 阶段装好，这里仅做完整性校验；缺件离线装不上会直接报错，而非悄悄全量重装
COPY --from=deps /app/node_modules ./node_modules
RUN pnpm install --frozen-lockfile --offline

# 复制全部源代码
COPY . .

# 生成生产构建
RUN pnpm run build

# ---- 第 3 阶段：生成运行时镜像 ----
FROM node:24-alpine AS runner

# 创建非 root 用户
RUN addgroup -g 1001 -S nodejs && adduser -u 1001 -S nextjs -G nodejs

WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV DOCKER_ENV=true

# 从构建器中复制 standalone 输出
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
# 仅复制运行时必需的 manifest 生成脚本，不将排查/测试脚本打入生产镜像
COPY --from=builder --chown=nextjs:nodejs /app/scripts/generate-manifest.js ./scripts/generate-manifest.js
# 从构建器中复制 start.js
COPY --from=builder --chown=nextjs:nodejs /app/start.js ./start.js
# 从构建器中复制 public 和 .next/static 目录
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# 切换到非特权用户
USER nextjs

EXPOSE 3000

# 使用自定义启动脚本，先预加载配置再启动服务器
CMD ["node", "start.js"]
