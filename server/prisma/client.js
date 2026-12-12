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

  const handleSignal = () => {
    disconnectPrisma()
      .catch((err) => {
        console.error('Error disconnecting Prisma on signal:', err.message);
      })
      .finally(() => {
        process.exit(0);
      });
  };

  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);
}

module.exports = { prisma, disconnectPrisma };