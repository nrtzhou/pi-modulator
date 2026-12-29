export function createCache() {
  const values = new Map();
  const locks = new Map();
  return {
    values,
    locks,
    acquire(key) {
      const token = (locks.get(key) ?? 0) + 1;
      locks.set(key, token);
      return token;
    },
    release(key, token) {
      if (locks.get(key) === token) {
        locks.delete(key);
      }
    },
    read(key) {
      return values.get(key);
    },
    write(key, value) {
      values.set(key, value);
    },
  };
}

export function getOrLoad(cache, key, loader) {
  const token = cache.acquire(key);
  try {
    const cached = cache.read(key);
    if (cached !== undefined) {
      return cached;
    }
    const value = loader();
    cache.write(key, value);
    return value;
  } finally {
    cache.release(key, token);
  }
}
