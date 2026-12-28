# Official Apify Node.js 22 image (lightweight, zero SQLite/browser overhead)
FROM apify/actor-node:22

# Copy package manifests first for optimal Docker layer caching
COPY package*.json ./

# Install production dependencies only (zero LLM SDKs, zero headless browsers)
RUN npm --quiet set progress=false \
    && npm install --omit=dev --omit=optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version \
    && rm -rf ~/.npm

# Copy self-contained Actor source, .actor schemas, and pre-synced lib/ engine
COPY . ./

# Verify self-contained engine integrity at build time
RUN node scripts/sync-engine.js --verify-only

CMD ["npm", "start", "--silent"]
