// Model presets shown in the AI settings. "auto" lets the assistant's edge
// function choose: a low-cost paid model while there is credit, then whatever
// free models are live (supabase/functions/_shared/freeModels.ts).
export const DEFAULT_AI_MODEL = 'auto';

/** The previous default, still stored for most companies, now means "auto". */
export function normalizeAiModel(value: string | null | undefined): string {
  return !value || value === 'google/gemma-4-31b-it:free' ? DEFAULT_AI_MODEL : value;
}

export const AI_MODEL_PRESETS = [
  { value: 'auto',                                    label: '★ Automatique : payant économique, puis gratuit — recommandé' },
  // ── Gratuits (liste OpenRouter, déc. 2026) ────────────────
  { value: 'nvidia/nemotron-3-ultra-550b-a55b:free',  label: '★ NVIDIA Nemotron 3 Ultra 550B (gratuit)' },
  { value: 'nvidia/nemotron-3.5-super-vl:free',       label: '★ NVIDIA Nemotron 3.5 Super (gratuit)' },
  { value: 'particle-ai/particle-1:free',             label: '★ Particle-1 (gratuit)' },
  { value: 'google/gemma-4-26b-a4b-it:free',          label: '★ Google Gemma 4 26B (gratuit)' },
  { value: 'nvidia/nemotron-3.5-lightning:free',      label: '★ NVIDIA Nemotron 3.5 Lightning — rapide (gratuit)' },
  { value: 'openrouter/free',                         label: '★ Auto : n\'importe quel modèle gratuit disponible' },
  // ── Payants (crédit OpenRouter requis) ────────────────────
  { value: 'google/gemini-3.1-flash-lite',            label: 'Gemini 3.1 Flash Lite — économique' },
  { value: 'google/gemini-2.5-flash',                 label: 'Gemini 2.5 Flash' },
  { value: 'openai/gpt-4o-mini',                      label: 'GPT-4o Mini' },
  { value: 'anthropic/claude-haiku-4.5',              label: 'Claude Haiku 4.5' },
  { value: '__custom__',                              label: 'Modèle personnalisé…' },
];
