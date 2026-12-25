// Opens the assistant from anywhere (phone header, menu, side tab) without
// passing callbacks through the tree.
const EVENT = 'stocky:open-assistant';

export function openAssistant(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function onOpenAssistant(handler: () => void): () => void {
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
