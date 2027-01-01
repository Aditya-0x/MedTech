const { prisma } = require('../prisma/client');

/**
 * Connect to PostgreSQL database with retry logic
 */
async function connectDB() {
  try {
    const databaseUrl = process.env.DATABASE_URL;
    
    if (!databaseUrl) {
      console.warn('⚠️ DATABASE_URL is missing. Database features will be unavailable.');
      return false;
    }

    // Test connection
    await prisma.$connect();
    console.log('🚀 PostgreSQL Connected successfully');
    return true;
  } catch (error) {
    console.error(`❌ Error connecting to PostgreSQL: ${error.message}`);
    return false;
  }
}

/**
 * Ensure database is connected with retry logic
 */
async function ensureDbConnected() {
  if (!process.env.DATABASE_URL) {
    return false;
  }

  try {
    // Simple query to test connection
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch (error) {
    console.warn('⚠️ Database connection lost, attempting reconnect...');
    const ok = await connectDB();
    return ok;
  }
}

/**
 * Health check for database
 */
async function checkDbHealth() {
  if (!process.env.DATABASE_URL) {
    return {
      status: 'unhealthy',
      error: 'DATABASE_URL is not configured',
      timestamp: new Date().toISOString()
    };
  }

  try {
    const start = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: 'healthy',
      latencyMs: Date.now() - start,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error(`❌ Database health check failed: ${error.message}`);
    return {
      status: 'unhealthy',
      error: 'Database connectivity check failed',
      timestamp: new Date().toISOString()
    };
  }
}

module.exports = {
  connectDB,
  ensureDbConnected,
  checkDbHealth,
  prisma
};