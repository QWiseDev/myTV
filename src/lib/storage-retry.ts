export function createStorageRetry(
  isRetryable: (error: unknown) => boolean,
  beforeRetry?: () => Promise<void>,
) {
  return async function withRetry<Value>(
    operation: () => Promise<Value>,
    maxAttempts = 3,
  ): Promise<Value> {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await operation();
      } catch (error) {
        if (attempt === maxAttempts || !isRetryable(error)) throw error;
        console.error(
          'Error:',
          error instanceof Error ? error.message : String(error),
        );
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        await beforeRetry?.();
      }
    }
    throw new Error('Max retries exceeded');
  };
}
