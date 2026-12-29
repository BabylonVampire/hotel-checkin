# ---------- сборка ----------
FROM node:22.12-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY server/package.json server/package-lock.json server/
COPY server/prisma server/prisma
COPY client/package.json client/package-lock.json client/
RUN npm ci --prefix server && npm ci --prefix client
COPY shared shared
COPY server server
COPY client client
RUN npm run build --prefix server && npm run build --prefix client

# ---------- api: блоки системы на Node.js ----------
FROM node:22.12-alpine AS api
RUN apk add --no-cache openssl tzdata
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
COPY server/prisma prisma
RUN npm ci --omit=dev && npm cache clean --force
COPY server/scripts scripts
COPY --from=build /app/server/dist dist
USER node
CMD ["node", "scripts/start.js"]

# ---------- web: Nginx раздаёт страницы и передаёт /api серверу ----------
FROM nginx:1.27-alpine AS web
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
