# Official Apify Node.js 22 image (lightweight, deterministic, zero headless browser or LLM SDK bloat)
FROM apify/actor-node:22

# Copy package manifests first for optimal Docker layer caching
COPY package*.json ./

# Install production dependencies only
RUN npm --quiet set progress=false \
    && npm install --omit=dev --omit=optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && rm -rf ~/.npm

# Copy Actor source and .actor schemas
COPY . ./

# Verify module integrity at build time
RUN node -e "require('./src/main.js')"

CMD ["npm", "start", "--silent"]
