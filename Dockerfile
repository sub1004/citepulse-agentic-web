FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY scripts/connect-payments.js ./scripts/connect-payments.js
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV PORT=4173 HOST=0.0.0.0 NODE_ENV=production ALLOW_DEMO_UNLOCK=false
EXPOSE 4173
CMD ["node", "--no-warnings", "src/server.js"]
