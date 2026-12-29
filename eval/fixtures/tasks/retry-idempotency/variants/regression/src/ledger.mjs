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
      send({ key, amount });
      if (!ledger.entries.some((entry) => entry.key === key)) {
        ledger.record(key, amount);
      }
      return { ok: true, attempts: attempt };
    } catch (error) {
      lastError = error;
    }
  }
  return { ok: false, attempts: 3, error: lastError?.message ?? "unknown" };
}
