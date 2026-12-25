import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatModelChain, isFree, speechModelChain, type LiveModel } from '../../supabase/functions/_shared/freeModels';
import { chainErrorMessage, classify, dailyBudget, openStream, paidAllowed, runChain, transcribe } from '../../supabase/functions/_shared/aiChain';
import { AI_MODEL_PRESETS, DEFAULT_AI_MODEL, normalizeAiModel } from '../utils/aiModels';

const m = (id: string, tools?: boolean, output = ['text']): LiveModel => ({ id, output, tools });
const LIVE = [
  m('google/lyria-4', undefined, ['text', 'audio']),
  m('google/gemini-3.1-flash-lite', true),
  m('particle-ai/particle-1:free'),
  m('new/model:free'),
  m('scaledown/toolcall:free'),
  m('no/tools:free', false),
  m('openai/gpt-6.3-astra'),
];

describe('which models are tried', () => {
  it('never treats a per-request model as free', () => {
    expect(isFree('google/lyria-4')).toBe(false);
    expect(chatModelChain(LIVE)).not.toContain('google/lyria-4');
  });

  it('hears voice notes with transcription models, the free one last', () => {
    expect(speechModelChain()[0]).toBe('google/gemini-3.5-transcribe');
    expect(speechModelChain().filter(isFree)).toEqual([speechModelChain().at(-1)]);
    expect(speechModelChain('my/model, google/gemini-3.5-transcribe').slice(0, 2)).toEqual(['my/model', 'google/gemini-3.5-transcribe']);
  });

  it('leaves out models that cannot use tools', () => {
    expect(chatModelChain(LIVE)).not.toContain('no/tools:free');
    expect(chatModelChain(LIVE, 'no/tools:free')).not.toContain('no/tools:free');
  });

  it('chats with the low-cost model, then live free ones', () => {
    const expected = ['google/gemini-3.1-flash-lite', 'particle-ai/particle-1:free', 'openrouter/free', 'new/model:free'];
    for (const auto of [undefined, '', 'auto', 'google/gemma-4-31b-it:free']) {
      expect(chatModelChain(LIVE, auto).slice(0, 4)).toEqual(expected);
    }
  });

  it('puts the model picked in the settings first, unless it was retired', () => {
    expect(chatModelChain(LIVE, 'openai/gpt-6.3-astra')[0]).toBe('openai/gpt-6.3-astra');
    expect(chatModelChain(LIVE, 'gone/model')).not.toContain('gone/model');
  });

  it('still has models to try when the list cannot be read', () => {
    expect(chatModelChain(null).length).toBeGreaterThan(4);
  });
});

describe('spending rules', () => {
  it('stops paid models near the key limit or at the daily budget', () => {
    expect(paidAllowed({ limit_remaining: 1.9, usage_daily: 0.1 }, 0.5)).toBe(true);
    expect(paidAllowed({ limit_remaining: null, usage_daily: 0.1 }, 0.5)).toBe(true);
    expect(paidAllowed({ limit_remaining: 0.04, usage_daily: 0.1 }, 0.5)).toBe(false);
    expect(paidAllowed({ limit_remaining: 1, usage_daily: 0.5 }, 0.5)).toBe(false);
    expect(paidAllowed(null, 0)).toBe(false);
  });

  it('reads the budget secret', () => {
    expect(dailyBudget(undefined)).toBe(0.5);
    expect(dailyBudget('1,5')).toBe(1.5);
    expect(dailyBudget('0')).toBe(0);
    expect(dailyBudget('abc')).toBe(0.5);
  });

  it('tells the errors apart', () => {
    expect(classify(402, '')).toBe('credit');
    expect(classify(403, 'Key limit exceeded')).toBe('credit');
    expect(classify(403, 'flagged by moderation')).toBe('other');
    expect(classify(401, '')).toBe('key');
    expect(classify(429, 'free-models-per-day')).toBe('free-quota');
    expect(classify(429, 'slow down')).toBe('other');
  });
});

describe('moving to the next model', () => {
  const PAID = 'google/gemini-3.1-flash-lite', PAID2 = 'google/gemini-3.5-flash-lite';
  const F1 = 'a/one:free', F2 = 'b/two:free';
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const answer = (t: string) => reply({ text: t });
  const sse = (...events: unknown[]) =>
    new Response([': OPENROUTER PROCESSING\n\n', ...events.map(e => `data: ${JSON.stringify(e)}\n\n`), 'data: [DONE]\n\n'].join(''));
  const delta = (content: string) => ({ choices: [{ delta: { content } }] });
  let asked: string[];
  let bodies: Record<string, unknown>[];
  const serve = (by: Record<string, () => Response>) => {
    asked = []; bodies = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      asked.push(body.model); bodies.push(body);
      return by[body.model]();
    }));
  };
  const ask = (models: string[], paidOk = true) =>
    runChain(models, paidOk, (model, signal) => transcribe('k', model, 'QUJD', 'webm', signal));
  const stream = async (models: string[]) => {
    const r = await runChain(models, true, (model, signal, started) => openStream('k', model, [], 100, signal, started));
    return 'error' in r ? r : { model: r.model, text: await new Response(r.value).text() };
  };

  beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each([[402, 'Insufficient credits'], [403, 'Key limit exceeded']])('falls back to free models on %i', async (code, message) => {
    serve({ [PAID]: () => reply({ error: { message } }, code), [F1]: () => reply({}, 503), [F2]: () => answer('ok') });
    expect(await ask([PAID, PAID2, F1, F2])).toEqual({ value: 'ok', model: F2 });
    expect(asked).toEqual([PAID, F1, F2]);
  });

  it('does not touch paid models when they are not allowed', async () => {
    serve({ [F1]: () => answer('ok') });
    await ask([PAID, F1], false);
    expect(asked).toEqual([F1]);
  });

  it('only sends paid requests to hosts that keep nothing', async () => {
    serve({ [PAID]: () => reply({}, 503), [F1]: () => answer('ok') });
    await ask([PAID, F1]);
    expect(bodies[0].provider).toEqual({ data_collection: 'deny' });
    expect(bodies[1].provider).toBeUndefined();
  });

  it('reads an error sent with HTTP 200', async () => {
    serve({ [PAID]: () => reply({ error: { code: 402, message: 'x' } }), [F1]: () => answer('ok') });
    expect(await ask([PAID, PAID2, F1])).toEqual({ value: 'ok', model: F1 });
  });

  it('takes silence for an answer, and names no language', async () => {
    serve({ [PAID]: () => answer(' ') });
    expect(await ask([PAID, F1])).toEqual({ value: '', model: PAID });
    expect(bodies[0]).not.toHaveProperty('language');
    expect(bodies[0].input_audio).toEqual({ data: 'QUJD', format: 'webm' });
  });

  it('accepts a stream that starts with a tool call', async () => {
    serve({ [PAID]: () => sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'my_work', arguments: '{}' } }] } }] }) });
    expect(await stream([PAID, F1])).toMatchObject({ model: PAID });
  });

  it('stops at a refused key and explains it', async () => {
    serve({ [PAID]: () => reply({}, 401) });
    const r = await ask([PAID, F1]);
    expect(asked).toEqual([PAID]);
    expect('error' in r && chainErrorMessage(r.error).message).toMatch(/OPENROUTER_API_KEY/);
  });

  it('skips a stream that fails or stays empty, and keeps the whole answer', async () => {
    serve({
      [PAID]: () => sse({ error: { code: 502, message: 'provider down' } }),
      [F1]: () => sse({ choices: [{ delta: { content: '' } }] }),
      [F2]: () => sse(delta('Bon'), delta('jour')),
    });
    const r = await stream([PAID, F1, F2]) as { model: string; text: string };
    expect(r.model).toBe(F2);
    expect(r.text).toContain('Bon');
    expect(r.text).toContain('jour');
    expect(r.text).toContain('[DONE]');
  });
});

describe('settings', () => {
  it('shows the old stored default as automatic', () => {
    expect(normalizeAiModel('google/gemma-4-31b-it:free')).toBe('auto');
    expect(normalizeAiModel(null)).toBe('auto');
    expect(normalizeAiModel('openai/gpt-4o-mini')).toBe('openai/gpt-4o-mini');
    expect(AI_MODEL_PRESETS[0].value).toBe(DEFAULT_AI_MODEL);
  });
});
