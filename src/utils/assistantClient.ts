// Talks to the `assistant` edge function: warm-up, voice notes, and the
// conversation, where the model asks for tools that run on this device.

import { supabase } from '@/integrations/supabase/client';
import { getToken } from './session';
import { getCompanyContext } from './supabaseCompanyFilter';
import type { ToolOutcome } from './assistantTools';
import type { VoiceNote } from './voice';

const ENDPOINT = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/assistant`;
/** Tool rounds in one answer; past it the model must answer with what it has. */
const MAX_ROUNDS = 5;

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export interface WireMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_details?: unknown[];
}

async function call(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  const accessToken = (await supabase.auth.getSession().catch(() => null))?.data.session?.access_token;
  if (!accessToken) throw new Error('Session expirée : reconnectez-vous.');
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ ...body, company_id: getCompanyContext().companyId, session_token: getToken() }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(navigator.onLine ? 'Connexion interrompue. Réessayez.' : 'L’assistant a besoin d’internet.');
  }
  if (!response.ok) {
    const out = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(out?.error || `L’assistant ne répond pas (erreur ${response.status}).`);
  }
  return response;
}

/** Starts the server side while the user is still typing or speaking. */
export function warmAssistant(): void {
  call({ mode: 'warm' }).catch(() => { /* the question itself will say what is wrong */ });
}

export async function transcribeNote(note: VoiceNote, signal?: AbortSignal): Promise<string> {
  const response = await call({ mode: 'transcribe', audio: note.audio, format: note.format }, signal);
  return String((await response.json()).text || '').trim();
}

/** Puts the pieces of a streamed answer back together. Exported for tests. */
export async function readStream(body: ReadableStream<Uint8Array>, onText: (soFar: string) => void): Promise<WireMessage> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const calls: ToolCall[] = [];
  const notes: unknown[] = [];
  let text = '';
  let buffer = '';
  let finished = false;

  const take = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (data === '[DONE]') { finished = true; return; }
    let event: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- OpenAI-style stream event
    try { event = JSON.parse(data); } catch { return; }
    if (event.error) throw new Error('Réponse interrompue. Réessayez.');
    const choice = event.choices?.[0];
    if (choice?.finish_reason) finished = true;
    const delta = choice?.delta;
    if (!delta) return;
    if (delta.reasoning_details?.length) notes.push(...delta.reasoning_details);
    if (delta.content) { text += delta.content; onText(text); }
    for (const part of delta.tool_calls || []) {
      const slot = calls[part.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (part.id) slot.id = part.id;
      if (part.function?.name) slot.function.name = part.function.name;
      if (part.function?.arguments) slot.function.arguments += part.function.arguments;
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? '\n' : decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) take(line.trimEnd());
    if (done) break;
  }
  if (!finished) throw new Error('Réponse interrompue. Réessayez.');
  const asked = calls.filter(c => c?.function.name).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  return {
    role: 'assistant', content: text || null,
    ...(asked.length ? { tool_calls: asked } : {}),
    ...(notes.length ? { reasoning_details: notes } : {}),
  };
}

export interface AskOptions {
  /** The conversation so far, ending with the user's message. */
  messages: WireMessage[];
  tools: string[];
  page: string;
  run: (name: string, args: string) => Promise<ToolOutcome>;
  onText: (text: string) => void;
  onTool: (names: string[], outcomes: ToolOutcome[] | null) => void;
  signal: AbortSignal;
}

/** One question: calls the model until it answers, running the tools it asks for. Returns the messages to remember. */
export async function askAssistant({ messages, tools, page, run, onText, onTool, signal }: AskOptions): Promise<WireMessage[]> {
  const added: WireMessage[] = [];
  let lastModel: string | null = null;
  // Text written before a tool call stays above what comes after it.
  let written = '';
  for (let round = 0; ; round++) {
    const response = await call({
      messages: [...messages, ...added], tools: round < MAX_ROUNDS ? tools : [], page, last_model: lastModel,
    }, signal);
    if (!response.body) throw new Error('Réponse vide. Réessayez.');
    lastModel = response.headers.get('x-ai-model');
    const answer = await readStream(response.body, text => onText(written + text));
    added.push(answer);
    if (!answer.tool_calls?.length || round >= MAX_ROUNDS) {
      if (!(written + (answer.content || '')).trim()) throw new Error('L’assistant n’a pas répondu. Réessayez.');
      break;
    }
    if (answer.content?.trim()) written += `${answer.content.trim()}\n\n`;
    const names = answer.tool_calls.map(c => c.function.name);
    onTool(names, null);
    const outcomes = await Promise.all(answer.tool_calls.map(c => run(c.function.name, c.function.arguments)));
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    onTool(names, outcomes);
    answer.tool_calls.forEach((c, i) => added.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(outcomes[i].result) }));
    // A quote proposal is the answer: no need to wait for a closing sentence.
    if (outcomes.every(o => o.proposal)) {
      const message = outcomes.find(o => o.message)?.message;
      if (message && !answer.content?.trim()) onText(written + message);
      break;
    }
  }
  // The model's notes are only needed while it works on this question.
  return added.map(({ reasoning_details: _notes, ...m }) => m);
}
