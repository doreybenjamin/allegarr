# syntax=docker/dockerfile:1@sha256:4edf897a3ffa55b89f906fc8cc78afdb3f1834cc9c7083565e611a8a7d5fe99e

# Base images are pinned by digest: the image is rebuilt from the same bytes. Update both digests together when Node moves.

# Build stage: compilers for the native modules (better-sqlite3, argon2) live here only.
FROM node:22-bookworm@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
RUN pnpm build
# Only what runs in production goes to the next stage.
RUN pnpm prune --prod

FROM node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d
ENV NODE_ENV=production \
    DATA_DIR=/config \
    PORT=8080
WORKDIR /app
COPY --from=build /app/package.json ./
# Apache-2.0: the licence travels with the image.
COPY LICENSE NOTICE ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
RUN mkdir /config /keys && chown 1000:1000 /config /keys
USER 1000:1000
EXPOSE 8080
VOLUME /config
# No curl in the image: node asks /health itself.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server/main.js"]
