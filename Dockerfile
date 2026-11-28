# Multi-stage build for NestJS + Prisma + Neon + Cloudinary
FROM node:22-alpine AS builder

WORKDIR /app

# Install dependencies
COPY package.json package-lock.json ./
RUN npm ci

# Copy source code (including prisma/schema.prisma)
COPY . .

# Generate Prisma Client into src/generated/prisma before building
RUN npx prisma generate

# Build the NestJS application
RUN npm run build

# Production stage
FROM node:22-alpine AS runner

WORKDIR /app

# Set production environment
ENV NODE_ENV=production

# Copy built application and node_modules from builder
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/prisma ./prisma

# Expose the application port (Render sets PORT automatically)
EXPOSE 3000

# Start the application directly with node so signals and logs pass straight through
CMD ["node", "dist/src/main.js"]


