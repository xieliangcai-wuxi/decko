FROM node:22-alpine

WORKDIR /app

# Default to a fast mirror in mainland China; override with --build-arg NPM_REGISTRY=...
ARG NPM_REGISTRY=https://registry.npmmirror.com

# Install dependencies first so this layer stays cached when only source files change.
COPY package.json package-lock.json ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/engine/package.json ./packages/engine/package.json
COPY packages/shared/package.json ./packages/shared/package.json

RUN npm ci --registry="${NPM_REGISTRY}" --no-audit --no-fund && npm cache clean --force

# Copy application source and build the production web bundle.
COPY . .
RUN npm run build

ENV NODE_ENV=production \
    PORT=8787

EXPOSE 8787

CMD ["npm", "run", "start"]
