FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
COPY vendor ./vendor
RUN npm install --global npm@11.13.0 && npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build
RUN npm install --global npm@11.13.0 && npm prune --omit=dev

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update \
  && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core \
  && fc-cache -f \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nestjs

COPY --from=builder --chown=nestjs:nodejs /app/package*.json ./
COPY --from=builder --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nestjs:nodejs /app/vendor ./vendor
COPY --from=builder --chown=nestjs:nodejs /app/dist ./dist
COPY --from=builder --chown=nestjs:nodejs /app/supabase ./supabase
COPY --from=builder --chown=nestjs:nodejs /app/scripts/telegram-webhook.mjs /app/scripts/whatsapp-setup.mjs /app/scripts/chat-webhook-check.mjs ./scripts/

USER nestjs
EXPOSE 3000
CMD ["node", "dist/main.js"]
