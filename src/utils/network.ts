/** The request got no answer in time. */
export class NoAnswerError extends Error {}

/** A request that never reached the server, as opposed to one it refused. */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof NoAnswerError) return true;
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
  // Chrome, Safari and Firefox each word it their own way.
  return /failed to fetch|load failed|networkerror|network request failed|network connection was lost|appears to be offline|fetch failed|failed to send a request to the edge function/i.test(message);
}

/**
 * Read from the server, or from this device's copy without a connection
 * (a tablet can also be on a Wi-Fi that has no internet). `copy` answers
 * undefined when the device has none: the network error is then thrown.
 */
export async function orDeviceCopy<T>(server: () => Promise<T>, copy: () => Promise<T | undefined>): Promise<T> {
  const kept = () => copy().catch(() => undefined);
  if (!navigator.onLine) {
    const found = await kept();
    if (found !== undefined) return found;
  }
  try {
    return await server();
  } catch (error) {
    const found = isNetworkError(error) ? await kept() : undefined;
    if (found === undefined) throw error;
    return found;
  }
}
