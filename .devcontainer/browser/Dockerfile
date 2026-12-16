# kennel:generated sha256=5916dd06f356524eb80782078db0e55a63bbba202323c47d4958da4a374ebce6
# The browser capability (kennel docs: decisions/0015): Chromium and Playwright MCP, pinned by the
# package-lock.json beside this file (Playwright fixes the Chromium build). `kennel up` builds it.
# The agent drives it only through kennel's MCP proxy (http://browser:8931/mcp), and
# it reaches only the agent's ports in browser.ports, as http://localhost:<port>: no internet, no
# host, no other container.
FROM node:lts-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    HOME=/tmp \
    npm_config_cache=/tmp/npm
WORKDIR /opt/kennel-browser
COPY package.json package-lock.json ./
# npm ci refuses bytes that differ from the lockfile's integrity hashes. Chromium comes from the
# exact Playwright release the lockfile pins (over HTTPS; Playwright does not hash-check it).
RUN npm ci --no-audit --no-fund --loglevel=error \
 && npx --no-install playwright install --with-deps chromium \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /tmp/npm /root/.npm
COPY relay.mjs config.json ./
# Which agent ports the relay serves on 127.0.0.1, and the forward name it dials for each.
ENV KENNEL_BROWSER_FORWARDS="5173=preview-5173"
# --allowed-hosts: the name kennel's proxy uses (Playwright MCP serves only localhost otherwise).
# --allowed-origins: the agent's ports only, behind a network that reaches nothing else anyway.
CMD ["sh", "-c", "node /opt/kennel-browser/relay.mjs & cd /opt/kennel-browser && exec npx --no-install @playwright/mcp --port 8931 --host 0.0.0.0 --isolated --no-sandbox --headless --allowed-hosts mcp-browser:8931 --allowed-origins 'http://localhost:5173' --config /opt/kennel-browser/config.json"]
