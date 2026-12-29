export function createLedger() {
  const entries = [];
  return {
    entries,
    record(key, amount) {
      entries.push({ key, amount });
    },
  };
}

export function submitWithRetry(ledger, { key, amount, send }) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      ledger.record(key, amount);
      send({ key, amount });
      return { ok: true, attempts: attempt };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
