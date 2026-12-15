# print-me-this viewer: web app + API over a workshop repo, with a current OpenSCAD (Manifold).
# Build from the repo root:   docker build -f viewer/Dockerfile -t print-me-this-viewer .
# Run with viewer/compose.yaml (mounts the repo read-only, keeps renders in a volume).
#
# Pin both bases by digest once pulled, e.g.
#   docker buildx imagetools inspect openscad/openscad:dev.2026-10-26 --format '{{json .Manifest.Digest}}'
# and append @sha256:... to the tags below (or pass --build-arg). OpenSCAD's `dev.<date>` tags
# are nightly builds from master; `latest` is still 2021.01 (CGAL only, much slower).
ARG NODE_IMAGE=node:24-trixie-slim
ARG OPENSCAD_IMAGE=openscad/openscad:dev.2026-10-26

FROM ${NODE_IMAGE} AS node

# --- Build the web bundle ------------------------------------------------------------------------
FROM node AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY viewer/package.json viewer/
COPY packages/printer/package.json packages/printer/
RUN npm ci -w viewer --no-audit --no-fund
COPY viewer/ viewer/
RUN npm run build -w viewer

# --- Production dependencies only ----------------------------------------------------------------
FROM node AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY viewer/package.json viewer/
COPY packages/printer/package.json packages/printer/
RUN npm ci -w viewer --omit=dev --no-audit --no-fund

# --- Runtime: OpenSCAD's own Debian image plus the node binary -----------------------------------
FROM ${OPENSCAD_IMAGE}
USER root
# Liberation fonts: OpenSCAD's default for text() (labels on calibration parts).
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-liberation2 fontconfig \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /nonexistent --shell /usr/sbin/nologin viewer \
 && install -d -o viewer -g viewer /cache
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/viewer/dist viewer/dist
COPY viewer/package.json viewer/
COPY viewer/src viewer/src
# Shared with the printer bridge: Moonraker client, G-code guard (a workspace package).
COPY packages/printer/package.json packages/printer/
COPY packages/printer/src packages/printer/src

ENV NODE_ENV=production \
    WORKSHOP=/workshop \
    VIEWER_CACHE=/cache \
    PORT=5173 \
    HOST=0.0.0.0
USER viewer
EXPOSE 5173
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:5173/api/info').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "viewer/src/server/main.ts"]
# Don't inherit a CMD from the OpenSCAD image as extra arguments.
CMD []
