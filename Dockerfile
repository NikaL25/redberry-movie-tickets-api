# Multi-stage build for NestJS + Prisma + Neon + Cloudinary
FROM node:22-alpine AS builder

WORKDIR /app

# Install dependencies
COPY package.json package-lock.json ./
RUN npm ci

# Install Prisma CLI (needed for prisma generate at build time)
RUN npx prisma generate

# Copy source code
COPY . .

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

# Ensure Prisma Client is available in production
RUN npx prisma generate

# Expose the application port (Render sets PORT automatically)
EXPOSE 3000

# Start the application using the production command
CMD ["npm", "run", "start:prod"]
