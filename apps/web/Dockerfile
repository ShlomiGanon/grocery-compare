# Build context must be the monorepo root (see docker-compose.yml).
FROM node:20-alpine
RUN npm i -g pnpm
WORKDIR /repo
# NEXT_PUBLIC_* values are inlined at build time: this is the URL the BROWSER uses to reach the API.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
COPY . .
RUN pnpm install --frozen-lockfile --filter @grocery/web...
RUN pnpm --filter @grocery/web build
EXPOSE 3000
CMD ["pnpm", "--filter", "@grocery/web", "start"]
