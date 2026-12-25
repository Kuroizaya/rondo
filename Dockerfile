FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run typecheck && npm run build

FROM node:22-alpine AS app
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server server
COPY shared shared
COPY --from=build /app/dist dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD wget -qO- "http://127.0.0.1:$PORT/api/health" || exit 1
CMD ["node", "server/main.ts"]

# The default image is the public demo: the same app with its own small PostgreSQL, for free hosts
# that run a single container. For real use, build the "app" stage and give it a DATABASE_URL.
FROM app AS demo
USER root
RUN apk add --no-cache postgresql17
USER node
ENV PATH="/usr/libexec/postgresql17:$PATH" PGDATA=/home/node/pgdata
RUN initdb --auth=trust --encoding=UTF8 --locale-provider=builtin --locale=C.UTF-8 >/dev/null
COPY demo.sh ./
CMD ["sh", "demo.sh"]
