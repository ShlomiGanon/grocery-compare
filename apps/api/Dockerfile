# Build context must be the monorepo root (see docker-compose.yml).
# Stage 1: compile the API (+ packages/shared) to plain JavaScript with tsup.
FROM node:20-alpine AS build
# better-sqlite3 has no prebuilt binary for Alpine (musl) on every Node release: pnpm install may compile it
RUN apk add --no-cache python3 make g++ && npm i -g pnpm
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @grocery/api...
RUN pnpm --filter @grocery/api build
# runtime manifest = third-party production dependencies only (shared is bundled into dist/main.js)
RUN node -e "const p=require('./apps/api/package.json');require('fs').writeFileSync('/runtime-package.json',JSON.stringify({name:'grocery-api',private:true,type:'module',dependencies:p.dependencies}))"

# Stage 2: production dependencies. better-sqlite3 is native: use the prebuilt binary, fall back to compiling.
FROM node:20-alpine AS deps
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY --from=build /runtime-package.json package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

# Stage 3: slim runtime image. No TypeScript, no tsx, no compilers.
FROM node:20-alpine
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /runtime-package.json package.json
COPY --from=build /repo/apps/api/dist dist
COPY --from=build /repo/apps/api/migrations migrations
# tracked configuration read at runtime (outside /data, which is the database volume)
COPY --from=build /repo/data/clubs.json /repo/data/popular-baskets.json config/
RUN mkdir -p /data && chown node:node /data
ENV DATABASE_PATH=/data/grocery.db CLUBS_FILE=/app/config/clubs.json POPULAR_BASKETS_FILE=/app/config/popular-baskets.json
VOLUME /data
USER node
EXPOSE 4000
# NODE_ENV=production + a real JWT_SECRET must be provided by the deployment environment.
CMD ["node", "dist/main.js"]
