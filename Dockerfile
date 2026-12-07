FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY scripts ./scripts
COPY packs ./packs
RUN pnpm install --frozen-lockfile
# Vanilla assets are downloaded from Mojang while building the image; they are never committed.
RUN pnpm fetch-vanilla && pnpm build
ENV PORT=3000 NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "start"]
