/**
 * Prisma Client Singleton with Connection Pooling
 * Prevents multiple client instances in serverless environments
 */

const { PrismaClient } = require('@prisma/client');

const globalForPrisma = globalThis;

const prisma = globalForPrisma.prisma || new PrismaClient({
  log: process.env.NODE_ENV === 'development'
    ? ['query', 'error', 'warn']
    : ['error'],
  errorFormat: 'pretty',
});

// Store singleton on globalThis across all environments (prevents connection pool exhaustion in serverless)
globalForPrisma.prisma = prisma;

/**
 * Graceful shutdown handler
 */
async function disconnectPrisma() {
  await prisma.$disconnect();
}

if (!globalForPrisma.__prismaSignalHandlersRegistered) {
  globalForPrisma.__prismaSignalHandlersRegistered = true;

  process.once('beforeExit', () => {
    disconnectPrisma().catch((err) => {
      console.error('Error disconnecting Prisma on beforeExit:', err.message);
    });
  });
}

module.exports = { prisma, disconnectPrisma };