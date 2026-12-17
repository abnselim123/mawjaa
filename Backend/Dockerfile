# syntax=docker/dockerfile:1

FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S mawja && adduser -S mawja -G mawja
COPY --from=dependencies --chown=mawja:mawja /app/node_modules ./node_modules
COPY --chown=mawja:mawja package.json knexfile.js ./
COPY --chown=mawja:mawja src ./src
COPY --chown=mawja:mawja config ./config
COPY --chown=mawja:mawja docs ./docs
USER mawja
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["npm", "start"]

FROM node:22-alpine AS test
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY knexfile.js vitest.config.js ./
COPY src ./src
COPY tests ./tests
COPY config ./config
COPY scripts ./scripts
COPY docs ./docs
CMD ["npm", "test"]
