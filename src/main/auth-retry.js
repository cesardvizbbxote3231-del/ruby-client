'use strict';

const RETRYABLE_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ENOTFOUND', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']);
const RETRYABLE_MESSAGES = /client network socket disconnected before secure tls connection was established|socket hang up|network socket.*(?:closed|disconnected)|(?:request|connect) timed out|fetch failed.*(?:network|socket|tls)/i;

function isTransientAuthNetworkError(error) {
  const seen = new Set(); let current = error;
  for (let depth = 0; current && depth < 4 && !seen.has(current); depth++, current = current.cause) {
    seen.add(current);
    if (RETRYABLE_CODES.has(String(current.code || '').toUpperCase()) || RETRYABLE_MESSAGES.test(String(current.message || current))) return true;
  }
  return false;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function retryTransientAuth(operation, { attempts = 3, delayMs = 500, sleep = wait, onRetry = () => {} } = {}) {
  if (typeof operation !== 'function') throw new TypeError('operation debe ser una función');
  const max = Math.max(1, Math.min(5, Math.floor(Number(attempts) || 1)));
  for (let attempt = 1; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (attempt >= max || !isTransientAuthNetworkError(error)) throw error;
      try { onRetry(error, attempt, max); } catch {}
      await sleep(Math.max(0, Number(delayMs) || 0) * attempt);
    }
  }
}

module.exports = { isTransientAuthNetworkError, retryTransientAuth };
