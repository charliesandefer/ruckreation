# Ruckreation: one container serves the API and the built client on :3001.
# Not built or run during development here (no Docker on that machine), so try `docker build .` once.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
ENV NODE_ENV=production PORT=3001 \
    DATABASE_FILE=/data/ruckreation.db UPLOAD_DIR=/data/uploads
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY ACTIVITY_CATALOG.md event-feeds.json ./
COPY --from=build /app/dist ./dist
# Everything that must survive a restart lives under /data: mount a persistent volume there.
VOLUME /data
EXPOSE 3001
USER node
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:3001/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/index.ts"]
