# partsmith printer bridge.
# Build from the repo root:   docker build -f bridge/Dockerfile -t partsmith-bridge .
# State and certificates live in /data (BRIDGE_DIR): mount a directory or volume there.
# Pin the base by digest once pulled (docker buildx imagetools inspect node:24-trixie-slim).
ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY bridge/package.json bridge/
COPY viewer/package.json viewer/
COPY packages/printer/package.json packages/printer/
COPY packages/agent-auth/package.json packages/agent-auth/
RUN npm ci -w bridge --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY bridge/package.json bridge/
COPY bridge/src bridge/src
COPY packages/printer/package.json packages/printer/
COPY packages/printer/src packages/printer/src
COPY packages/agent-auth/package.json packages/agent-auth/
COPY packages/agent-auth/src packages/agent-auth/src
RUN install -d -o node -g node /data
ENV NODE_ENV=production \
    BRIDGE_DIR=/data \
    PORT=8765 \
    HOST=0.0.0.0
USER node
EXPOSE 8765
ENTRYPOINT ["node"]
CMD ["bridge/src/main.ts"]
