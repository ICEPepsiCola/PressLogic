FROM node:22-alpine

RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN pnpm install --frozen-lockfile --prod --filter nota-backend

COPY backend/src ./backend/src

ENV NODE_ENV=production
WORKDIR /app/backend
EXPOSE 3780
CMD ["node", "src/index.js"]
