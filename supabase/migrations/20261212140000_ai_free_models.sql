-- The free OpenRouter models stored as company defaults were retired.
-- Point companies still on an old free id to the new default. Paid or
-- custom models are left alone. (The assistant also falls back to any live
-- free model at runtime, so this is only to keep settings tidy.)
ALTER TABLE public.companies ALTER COLUMN ai_model SET DEFAULT 'google/gemma-4-31b-it:free';

UPDATE public.companies
SET ai_model = 'google/gemma-4-31b-it:free'
WHERE ai_model IN (
  'deepseek/deepseek-chat-v3-0324:free',
  'deepseek/deepseek-r1:free',
  'nvidia/nemotron-3-super-120b-a12b:free',
  'nvidia/llama-3.1-nemotron-70b-instruct:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'meta-llama/llama-4-scout:free',
  'mistralai/mistral-small-3.1-24b-instruct:free',
  'qwen/qwen3-8b:free',
  'qwen/qwen3-30b-a3b:free',
  'qwen/qwen3-235b-a22b:free',
  'microsoft/phi-4:free',
  'google/gemini-2.0-flash-exp:free'
);
