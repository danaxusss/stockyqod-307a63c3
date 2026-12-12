// Civility titles that can start a seller name ("M. Karim Alaoui"): skipped so
// the greeting says "Bonjour Karim", not "Bonjour M.".
const TITLES = new Set(['m', 'mr', 'mme', 'mlle', 'mm', 'dr', 'me', 'pr', 'monsieur', 'madame', 'mademoiselle', 'si', 'sid', 'lalla']);

/** First real name word of a display name, or '' when there is none. */
export function greetingName(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const first = words.find(word => !TITLES.has(word.replace(/[.,]/g, '').toLowerCase()));
  return first ?? '';
}
