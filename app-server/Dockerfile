# partsmith app server: the agent's questions and proposals, the user's answers.
# Build from the repo root:   docker build -f app-server/Dockerfile -t partsmith-app-server .
# Certificates and state live in /data (APP_DIR): mount a directory or volume there.
# Pin the base by digest once pulled (docker buildx imagetools inspect node:24-trixie-slim).
ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY app-server/package.json app-server/
COPY packages/agent-auth/package.json packages/agent-auth/
RUN npm ci -w app-server --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY app-server/package.json app-server/
COPY app-server/src app-server/src
COPY packages/agent-auth/package.json packages/agent-auth/
COPY packages/agent-auth/src packages/agent-auth/src
RUN install -d -o node -g node /data
ENV NODE_ENV=production \
    APP_DIR=/data \
    AGENT_PORT=8766 \
    USER_PORT=8767 \
    HOST=0.0.0.0
USER node
EXPOSE 8766
ENTRYPOINT ["node"]
CMD ["app-server/src/main.ts"]
