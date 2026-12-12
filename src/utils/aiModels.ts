// Model presets shown in the AI settings. Free ids on OpenRouter change often:
// the assistant's edge function also falls back to whatever free models are
// live at the time, so a retired id here no longer breaks the chat.
export const DEFAULT_AI_MODEL = 'google/gemma-4-31b-it:free';

export const AI_MODEL_PRESETS = [
  // ── Gratuits (liste OpenRouter, déc. 2026) ────────────────
  { value: 'google/gemma-4-31b-it:free',              label: '★ Google Gemma 4 31B (gratuit) — recommandé' },
  { value: 'nvidia/nemotron-3-ultra-550b-a55b:free',  label: '★ NVIDIA Nemotron 3 Ultra 550B (gratuit)' },
  { value: 'nvidia/nemotron-3.5-super-vl:free',       label: '★ NVIDIA Nemotron 3.5 Super (gratuit)' },
  { value: 'particle-ai/particle-1:free',             label: '★ Particle-1 (gratuit)' },
  { value: 'google/gemma-4-26b-a4b-it:free',          label: '★ Google Gemma 4 26B (gratuit)' },
  { value: 'nvidia/nemotron-3.5-lightning:free',      label: '★ NVIDIA Nemotron 3.5 Lightning — rapide (gratuit)' },
  { value: 'openrouter/free',                         label: '★ Auto : n\'importe quel modèle gratuit disponible' },
  // ── Payants (crédit OpenRouter requis) ────────────────────
  { value: 'google/gemini-2.5-flash',                 label: 'Gemini 2.5 Flash' },
  { value: 'openai/gpt-4o-mini',                      label: 'GPT-4o Mini' },
  { value: 'anthropic/claude-haiku-4.5',              label: 'Claude Haiku 4.5' },
  { value: '__custom__',                              label: 'Modèle personnalisé…' },
];
