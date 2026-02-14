# FinTrack Enhanced Bot Dockerfile
FROM node:18-alpine

WORKDIR /app

# Install build dependencies
RUN apk add --no-cache python3 make g++

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci --omit=dev

# Copy application code
COPY bot-enhanced.js ./bot.js
COPY openclaw-bridge.js ./

# Clean up
RUN apk del python3 make g++ && rm -rf /var/cache/apk/*

EXPOSE 8443

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD pgrep -f "node bot.js" || exit 1

CMD ["node", "bot.js"]
