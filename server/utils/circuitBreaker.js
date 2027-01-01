/**
 * Circuit Breaker Pattern Implementation for External API Calls
 * Prevents cascade failures when external services are down
 */

class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold || 5;
    this.resetTimeout = options.resetTimeout || 60000; // 1 minute
    this.timeout = options.timeout || 10000; // 10 seconds default
    this.successThreshold = options.successThreshold || 2;

    this.state = 'CLOSED'; // CLOSED, OPEN, HALF_OPEN
    this.failureCount = 0;
    this.lastFailureTime = null;
    this.successCount = 0;
    this.halfOpenInFlight = false;
  }

  async execute(operation) {
    let isHalfOpenProbe = false;

    if (this.state === 'OPEN') {
      const timeSinceFailure = Date.now() - this.lastFailureTime;
      if (timeSinceFailure >= this.resetTimeout) {
        this.state = 'HALF_OPEN';
        this.successCount = 0;
        this.halfOpenInFlight = true;
        isHalfOpenProbe = true;
      } else {
        throw new Error(
          `Circuit breaker OPEN for ${this.resetTimeout}ms. Last failure: ${new Date(this.lastFailureTime).toISOString()}`
        );
      }
    } else if (this.state === 'HALF_OPEN') {
      if (this.halfOpenInFlight) {
        throw new Error('Circuit breaker HALF_OPEN: probe already in progress');
      }
      this.halfOpenInFlight = true;
      isHalfOpenProbe = true;
    }

    const controller = new AbortController();
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        const timeoutError = new Error('Operation timeout');
        controller.abort(timeoutError);
        reject(timeoutError);
      }, this.timeout);
      if (typeof timeoutId.unref === 'function') {
        timeoutId.unref();
      }
    });

    try {
      const result = await Promise.race([
        operation(controller.signal),
        timeoutPromise
      ]);

      this.onSuccess();
      return result;
    } catch (error) {
      if (error?.skipCircuitBreaker !== true) {
        this.onFailure();
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      if (isHalfOpenProbe) {
        this.halfOpenInFlight = false;
      }
    }
  }

  onSuccess() {
    this.failureCount = 0;
    if (this.state === 'HALF_OPEN') {
      this.successCount++;
      if (this.successCount >= this.successThreshold) {
        this.state = 'CLOSED';
        this.successCount = 0;
      }
    }
  }

  onFailure() {
    this.failureCount++;
    this.lastFailureTime = Date.now();

    // Any failed probe in HALF_OPEN immediately re-opens the circuit
    if (this.state === 'HALF_OPEN' || this.failureCount >= this.failureThreshold) {
      this.state = 'OPEN';
      this.successCount = 0;
    }
  }

  getState() {
    return {
      state: this.state,
      failureCount: this.failureCount,
      lastFailureTime: this.lastFailureTime
    };
  }

  reset() {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.lastFailureTime = null;
    this.successCount = 0;
    this.halfOpenInFlight = false;
  }
}

// Create circuit breakers for each external service
const circuitBreakers = {
  who: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 30000, timeout: 15000 }),
  healthfinder: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 30000, timeout: 15000 }),
  pubmed: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 30000, timeout: 15000 }),
  clinicaltrials: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 30000, timeout: 15000 }),
  openfda: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 30000, timeout: 15000 }),
  mistral: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 60000, timeout: 60000 }),
  gemini: new CircuitBreaker({ failureThreshold: 5, resetTimeout: 60000, timeout: 60000 }),
  olamaps: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 30000, timeout: 30000 }),
  osm: new CircuitBreaker({ failureThreshold: 3, resetTimeout: 30000, timeout: 25000 }),
  email: new CircuitBreaker({ failureThreshold: 5, resetTimeout: 60000, timeout: 15000 }),
};

/**
 * Execute an operation with circuit breaker protection
 * @param {string} service - Service name (key in circuitBreakers)
 * @param {Function} operation - Async function to execute
 * @returns {Promise<any>}
 */
async function withCircuitBreaker(service, operation) {
  const breaker = circuitBreakers[service];
  if (!breaker) {
    return operation();
  }
  return breaker.execute(operation);
}

/**
 * Get health status of all circuit breakers
 */
function getCircuitBreakerHealth() {
  const health = {};
  for (const [name, breaker] of Object.entries(circuitBreakers)) {
    health[name] = breaker.getState();
  }
  return health;
}

module.exports = {
  CircuitBreaker,
  withCircuitBreaker,
  getCircuitBreakerHealth,
  circuitBreakers
};
