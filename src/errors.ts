export function safeError(label: string, error: unknown): Error {
  const name = error instanceof Error ? error.name : "Error";
  const safeName = /^[A-Za-z][A-Za-z0-9]{0,32}$/.test(name) ? name : "Error";
  return new Error(`pi-modulator internal error during ${label} (${safeName})`);
}

export function guardHandler<Args extends unknown[], Result>(
  label: string,
  handler: (...args: Args) => Result,
): (...args: Args) => Result {
  return (...args) => {
    try {
      return handler(...args);
    } catch (error) {
      throw safeError(label, error);
    }
  };
}
