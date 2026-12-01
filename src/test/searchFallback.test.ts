import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Web searches use Serper or Brave: when one fails (credits run out, key
// revoked, outage) the other answers, and the failing one is skipped for a while.

declare global {
  // The shared search module reads its keys from Deno.env (edge runtime).
  // eslint-disable-next-line no-var
  var Deno: { env: { get(name: string): string | undefined } };
}

const env: Record<string, string | undefined> = {};
globalThis.Deno = { env: { get: (name: string) => env[name] } };

const { searchWithFallback, resetSearchFallback } = await import('../../supabase/functions/_shared/webSearch');

const ok = (label: string) => vi.fn(async () => [label]);
const fails = (message: string) => vi.fn(async () => { throw new Error(message); });

beforeEach(() => {
  env.SERPER_API_KEY = 'serper-key';
  env.BRAVE_SEARCH_API_KEY = 'brave-key';
  resetSearchFallback();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('search with two providers', () => {
  it('uses Serper first when both work', async () => {
    const serper = ok('s'); const brave = ok('b');
    expect(await searchWithFallback({ serper, brave })).toEqual({ provider: 'serper', results: ['s'], fallbackFrom: null });
    expect(brave).not.toHaveBeenCalled();
  });

  it('answers with Brave when Serper fails, then skips Serper for 10 minutes', async () => {
    const serper = fails('Recherche indisponible (Serper 400)'); const brave = ok('b');
    expect(await searchWithFallback({ serper, brave })).toEqual({ provider: 'brave', results: ['b'], fallbackFrom: 'Recherche indisponible (Serper 400)' });
    await searchWithFallback({ serper, brave });
    expect(serper).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10 * 60 * 1000 + 1);
    await searchWithFallback({ serper, brave });
    expect(serper).toHaveBeenCalledTimes(2);
  });

  it('answers with Serper when Brave is the one that fails', async () => {
    const serper = fails('Recherche indisponible (Serper 400)'); const brave = ok('b');
    await searchWithFallback({ serper, brave }); // Serper now paused
    const brokenBrave = fails('Recherche indisponible (Brave 429)'); const serperBack = ok('s');
    expect(await searchWithFallback({ serper: serperBack, brave: brokenBrave }))
      .toEqual({ provider: 'serper', results: ['s'], fallbackFrom: 'Recherche indisponible (Brave 429)' });
  });

  it('passes the last error on when both fail', async () => {
    await expect(searchWithFallback({ serper: fails('Serper down'), brave: fails('Brave down') })).rejects.toThrow('Brave down');
  });
});

describe('search with a single provider', () => {
  it('uses Brave alone and passes its error on', async () => {
    env.SERPER_API_KEY = undefined;
    const serper = ok('s');
    expect((await searchWithFallback({ serper, brave: ok('b') })).provider).toBe('brave');
    await expect(searchWithFallback({ serper, brave: fails('Brave down') })).rejects.toThrow('Brave down');
    expect(serper).not.toHaveBeenCalled();
  });

  it('keeps retrying Serper when it is the only key', async () => {
    env.BRAVE_SEARCH_API_KEY = undefined;
    const serper = fails('Serper down');
    await expect(searchWithFallback({ serper, brave: ok('b') })).rejects.toThrow('Serper down');
    await expect(searchWithFallback({ serper, brave: ok('b') })).rejects.toThrow('Serper down');
    expect(serper).toHaveBeenCalledTimes(2);
  });

  it('refuses when no key is set', async () => {
    env.SERPER_API_KEY = undefined; env.BRAVE_SEARCH_API_KEY = undefined;
    await expect(searchWithFallback({ serper: ok('s'), brave: ok('b') })).rejects.toThrow(/SERPER_API_KEY ou BRAVE_SEARCH_API_KEY/);
  });
});
