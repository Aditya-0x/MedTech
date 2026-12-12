# Multi-stage Dockerfile for Med-Verify Server
# Build stage
FROM node:20-alpine AS builder

WORKDIR /app

# Install build dependencies (including openssl so Prisma detects OpenSSL 3.0.x)
RUN apk add --no-cache python3 make g++ openssl

# Copy package files and Prisma schema
COPY package*.json ./
COPY prisma ./prisma/

# Install production dependencies only (excludes nodemon)
RUN npm ci --omit=dev

# Generate Prisma Client into node_modules/.prisma
RUN npx prisma generate

# Copy source code
COPY . .

# Production stage
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 -G nodejs

# Install runtime dependencies (openssl required by Prisma Client / migrate engine on Alpine)
RUN apk add --no-cache \
    dumb-init \
    postgresql-client \
    curl \
    openssl

# Copy built artifacts and generated Prisma client from builder
COPY --from=builder --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nodejs:nodejs /app/package*.json ./
COPY --from=builder --chown=nodejs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nodejs:nodejs /app/index.js ./
COPY --from=builder --chown=nodejs:nodejs /app/routes ./routes
COPY --from=builder --chown=nodejs:nodejs /app/services ./services
COPY --from=builder --chown=nodejs:nodejs /app/utils ./utils
COPY --from=builder --chown=nodejs:nodejs /app/config ./config
COPY --from=builder --chown=nodejs:nodejs /app/middleware ./middleware

# Switch to non-root user
USER nodejs

# Expose port
EXPOSE 5000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD curl -f http://localhost:5000/health || exit 1

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]

# Start the application
CMD ["node", "index.js"]
