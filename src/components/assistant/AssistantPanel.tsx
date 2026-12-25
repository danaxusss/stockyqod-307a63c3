import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Bot, Loader2, Mic, Pencil, RotateCcw, Send, Square, Trash2, X } from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { useAccess } from '../../hooks/useAccess';
import { useAuth } from '../../hooks/useAuth';
import { useEscapeKey } from '../../hooks/useShortcuts';
import { useProductOverrides } from '../../hooks/useProductOverrides';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';
import { pageTitle } from '../../utils/pageTitles';
import { QuoteManager } from '../../utils/quoteManager';
import { saveQuoteAnywhere } from '../../utils/offlineQuotes';
import { askAssistant, transcribeNote, warmAssistant, type WireMessage } from '../../utils/assistantClient';
import { priceOf, quoteFromProposal, runTool, stockOf, toolNames, type AssistantScope, type Proposal, type ToolOutcome } from '../../utils/assistantTools';
import { MAX_RECORD_SECONDS, VoiceRecorder, canRecord, type VoiceNote } from '../../utils/voice';
import type { HomeDoc } from '../../utils/homeData';
import type { Product } from '../../types';
import { AssistantAnswer } from './AssistantAnswer';
import { ProposalCard } from './ProposalCard';

interface Turn {
  id: number;
  question: string;
  spoken: boolean;
  answer: string;
  proposal?: Proposal;
  /** What the assistant is doing right now. */
  step?: string;
  error?: string;
  /** The question's messages as the model saw them, for the next questions. */
  wire: WireMessage[];
}

const STEPS: Record<string, string> = {
  search_products: 'Recherche dans le catalogue…',
  search_documents: 'Lecture des documents…',
  search_clients: 'Recherche du client…',
  my_work: 'Lecture de votre journée…',
  propose_quote: 'Préparation du devis…',
  find_page: 'Recherche de la page…',
};

/** The latest questions keep what the tools returned ("the second one"), older ones only the words. */
function memory(turns: Turn[]): WireMessage[] {
  const done = turns.filter(t => t.wire.length).slice(-10);
  return done.flatMap((t, i) => (i >= done.length - 3
    ? t.wire
    : t.wire.filter(m => m.role !== 'tool' && m.content).map(({ role, content }) => ({ role, content }))));
}

export default function AssistantPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { state } = useAppContext();
  const { showToast } = useToast();
  const { access, modules } = useAccess();
  const { currentUser, canAccessBrand, canAccessStockLocation, getPriceDisplayType } = useAuth();
  const { getAllNames } = useProductOverrides();
  useEscapeKey(onClose, open);
  const keyboard = useKeyboardInset(open);

  const [turns, setTurns] = useState<Turn[]>([]);
  const [docs, setDocs] = useState<Map<string, HomeDoc>>(new Map());
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState<'off' | 'recording' | 'transcribing'>('off');
  const [seconds, setSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const nextId = useRef(1);
  const request = useRef<AbortController | null>(null);
  const recorder = useRef<VoiceRecorder | null>(null);
  const unsent = useRef<VoiceNote | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const reseller = getPriceDisplayType() === 'reseller';
  const scope = useMemo<AssistantScope>(() => ({
    access, modules, products: state.products, reseller, user: currentUser,
    allowed: p => getAllNames('brand', p.brand || '').some(name => canAccessBrand(name)),
    extraText: p => `${getAllNames('brand', p.brand || '').join(' ')} ${p.provider || ''}`,
    canSeeLocation: canAccessStockLocation,
  }), [access, modules, state.products, reseller, currentUser, getAllNames, canAccessBrand, canAccessStockLocation]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const products = useMemo(() => new Map(state.products.filter(scope.allowed).map(p => [p.barcode, p])), [state.products, scope]);

  const stopVoice = useCallback(() => {
    recorder.current?.cancel();
    recorder.current = null;
    setVoice(v => (v === 'recording' ? 'off' : v));
  }, []);

  // Never leave the microphone on behind a closed panel.
  useEffect(() => { if (open) warmAssistant(); else stopVoice(); }, [open, stopVoice]);
  useEffect(() => () => { recorder.current?.cancel(); request.current?.abort(); }, []);
  // With a mouse the field is ready to type in; on a phone it would raise the keyboard.
  useEffect(() => { if (open && window.matchMedia?.('(hover: hover)').matches) inputRef.current?.focus(); }, [open]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns, voice, keyboard, open]);

  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 120)}px`;
  }, [input, voice]);

  const ask = async (question: string, spoken = false, before: Turn[] = turns) => {
    const text = question.trim();
    if (!text || busy) return;
    const id = nextId.current++;
    const patch = (change: Partial<Turn>) => setTurns(list => list.map(t => (t.id === id ? { ...t, ...change } : t)));
    setTurns([...before, { id, question: text, spoken, answer: '', wire: [], step: 'Réflexion…' }]);
    setBusy(true);
    setVoiceError(null);
    const controller = new AbortController();
    request.current = controller;
    const user: WireMessage = { role: 'user', content: text };
    const onTool = (names: string[], outcomes: ToolOutcome[] | null) => {
      patch({ step: outcomes ? 'Réflexion…' : STEPS[names[0]] || 'Recherche…' });
      const found = outcomes?.flatMap(o => o.docs || []) || [];
      if (found.length) setDocs(known => new Map([...known, ...found.map(d => [d.number, d] as const)]));
      const proposal = outcomes?.map(o => o.proposal).filter(Boolean).pop();
      if (proposal) patch({ proposal });
    };
    try {
      const added = await askAssistant({
        messages: [...memory(before), user],
        tools: toolNames(scope.access),
        page: pageTitle(pathname) || '',
        run: (name, args) => runTool(name, args, scopeRef.current),
        onText: answer => patch({ answer, step: undefined }),
        onTool,
        signal: controller.signal,
      });
      patch({ wire: [user, ...added], step: undefined });
    } catch (error) {
      if (controller.signal.aborted) patch({ step: undefined, error: 'Arrêté.' });
      else patch({ step: undefined, error: error instanceof Error ? error.message : 'Une erreur est survenue.' });
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };

  const submit = () => { if (input.trim() && !busy) { ask(input); setInput(''); } };

  // ── Voice ──
  const transcribe = async (note: VoiceNote) => {
    setVoice('transcribing');
    setVoiceError(null);
    unsent.current = note;
    try {
      const text = await transcribeNote(note);
      unsent.current = null;
      setVoice('off');
      if (text) await ask(text, true);
      else setVoiceError('Je n’ai rien entendu. Réessayez plus près du micro.');
    } catch (error) {
      setVoice('off');
      setVoiceError(error instanceof Error ? error.message : 'Message vocal non transcrit.');
    }
  };

  const startVoice = async () => {
    if (busy || voice !== 'off') return;
    setVoiceError(null);
    unsent.current = null;
    const rec = new VoiceRecorder();
    recorder.current = rec;
    setSeconds(0);
    try {
      await rec.start();
      if (recorder.current === rec) setVoice('recording');
    } catch {
      recorder.current = null;
      setVoiceError('Micro inaccessible : autorisez le microphone pour Stocky dans les réglages du navigateur.');
    }
  };

  const finishVoice = async () => {
    const rec = recorder.current;
    if (!rec) return;
    recorder.current = null;
    setVoice('transcribing');
    const note = await rec.stop().catch(() => null);
    if (note) await transcribe(note);
    else { setVoice('off'); setVoiceError('Message trop court. Parlez, puis appuyez sur envoyer.'); }
  };
  const finishRef = useRef(finishVoice);
  finishRef.current = finishVoice;

  useEffect(() => {
    if (voice !== 'recording') return;
    const timer = setInterval(() => {
      const s = recorder.current?.elapsed ?? 0;
      setSeconds(s);
      if (s >= MAX_RECORD_SECONDS) finishRef.current();
    }, 250);
    return () => clearInterval(timer);
  }, [voice]);

  // ── Actions on what is shown ──
  const go = (to: string) => {
    // On a phone and a tablet the panel covers the page being opened.
    if (!window.matchMedia?.('(min-width: 1024px)').matches) onClose();
    navigate(to);
  };
  const priceType = reseller ? 'reseller' as const : 'normal' as const;
  const addToCart = (p: Product) => {
    QuoteManager.getInstance().addAtPrice(p, priceType, priceOf(p, priceType));
    showToast({ type: 'success', message: `${p.name} ajouté au devis` });
  };
  const proposalToCart = (proposal: Proposal) => {
    for (const line of proposal.lines) {
      const p = products.get(line.barcode);
      if (p) QuoteManager.getInstance().addAtPrice(p, line.priceType, priceOf(p, line.priceType), line.quantity);
    }
    showToast({ type: 'success', message: 'Articles ajoutés au panier de devis' });
  };
  const createQuote = async (turn: Turn) => {
    if (!turn.proposal || turn.proposal.created) return;
    const seller = currentUser?.custom_seller_name?.trim() || currentUser?.username || '';
    const quote = quoteFromProposal(turn.proposal, state.products, seller);
    if (!quote.items.length) throw new Error('Ces produits ne sont plus au catalogue.');
    await saveQuoteAnywhere(quote, null);
    setTurns(list => list.map(t => (t.id === turn.id && t.proposal
      ? { ...t, proposal: { ...t.proposal, created: { id: quote.id, number: quote.quoteNumber } } } : t)));
  };

  const reset = () => { request.current?.abort(); request.current = null; setBusy(false); setTurns([]); setDocs(new Map()); setVoiceError(null); inputRef.current?.focus(); };
  const retry = (turn: Turn) => ask(turn.question, turn.spoken, turns.filter(t => t.id !== turn.id));
  const edit = (turn: Turn) => {
    setTurns(list => list.filter(t => t.id < turn.id));
    setInput(turn.question);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const suggestions = [
    access.catalogue && 'Frigo 700 litres en stock, quel prix ?',
    access.catalogue && access.quotes && 'Devis pour 2 friteuses et 1 four à pizza',
    access.catalogue && 'واش كاين شي طابلة إينوكس؟',
    (access.quotes || access.billing || access.tasks) && 'Qu’est-ce qui m’attend aujourd’hui ?',
    access.billing && 'Combien de factures ce mois-ci, et combien reste impayé ?',
  ].filter((s): s is string => !!s).slice(0, 4);

  const iconButton = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors md:h-10 md:w-10 touch:h-11 touch:w-11';
  const locked = busy || voice !== 'off';

  return (
    <section
      role="dialog" aria-label="Assistant IA"
      className="flex min-h-0 flex-1 flex-col pt-[env(safe-area-inset-top)] lg:pt-0"
      style={keyboard ? { paddingBottom: keyboard } : undefined}
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary"><Bot className="h-4 w-4" aria-hidden="true" /></span>
        <h2 className="min-w-0 flex-1 truncate font-semibold text-foreground">Assistant</h2>
        {turns.length > 0 && (
          <button onClick={reset} className={`${iconButton} text-muted-foreground hover:bg-secondary`} aria-label="Nouvelle conversation" title="Nouvelle conversation"><RotateCcw className="h-4 w-4" /></button>
        )}
        <button onClick={onClose} className={`${iconButton} text-muted-foreground hover:bg-secondary`} aria-label="Fermer l’assistant" title="Fermer"><X className="h-5 w-5" /></button>
      </header>

      <div ref={listRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3" aria-live="polite">
        {!turns.length && (
          <div className="space-y-3 pt-4">
            <p className="px-1 text-sm text-muted-foreground">Demandez un prix, un stock, un devis, un client… en français, darija ou anglais, en écrivant ou en parlant.</p>
            <div className="space-y-2">
              {suggestions.map(s => (
                <button key={s} dir="auto" disabled={locked} onClick={() => ask(s)} className="block min-h-11 w-full rounded-xl border border-border px-3 py-2 text-start text-sm text-foreground hover:bg-secondary disabled:opacity-50">{s}</button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, i) => (
          <div key={turn.id} className="space-y-2">
            <div className="flex items-center justify-end gap-1">
              {i === turns.length - 1 && !busy && voice === 'off' && (
                <button onClick={() => edit(turn)} className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary" aria-label="Corriger ce message" title="Corriger ce message"><Pencil className="h-3.5 w-3.5" /></button>
              )}
              <p dir="auto" className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">{turn.question}</p>
            </div>
            {turn.answer && (
              <AssistantAnswer
                text={turn.answer} products={products} docs={docs} modules={modules} writing={busy && i === turns.length - 1}
                price={p => priceOf(p, priceType)} stock={p => stockOf(p, canAccessStockLocation)}
                onOpen={go} onAdd={access.quotes ? addToCart : undefined}
              />
            )}
            {turn.proposal && (
              <ProposalCard proposal={turn.proposal} products={products} onCreate={() => createQuote(turn)} onCart={() => proposalToCart(turn.proposal!)} onOpen={go} />
            )}
            {turn.step && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{turn.step}</p>}
            {turn.error && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground" role="alert">
                <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                <span className="min-w-0 flex-1">{turn.error}</span>
                {i === turns.length - 1 && <button onClick={() => retry(turn)} className="min-h-9 rounded-lg px-2 font-semibold text-primary hover:bg-secondary">Réessayer</button>}
              </div>
            )}
          </div>
        ))}

        {voice === 'transcribing' && <p className="flex items-center justify-end gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Transcription…</p>}
      </div>

      <footer className={`shrink-0 border-t border-border p-2 ${keyboard ? '' : 'pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:pb-2'}`}>
        {voiceError && (
          <div className="mb-2 flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-1.5 text-sm text-foreground" role="alert">
            <span className="min-w-0 flex-1">{voiceError}</span>
            {unsent.current && <button onClick={() => unsent.current && transcribe(unsent.current)} className="min-h-9 font-semibold text-primary">Réessayer</button>}
          </div>
        )}
        {voice === 'recording' ? (
          <div className="flex items-center gap-2">
            <button onClick={stopVoice} className={`${iconButton} text-muted-foreground hover:bg-secondary`} aria-label="Annuler le message vocal"><Trash2 className="h-5 w-5" /></button>
            <p className="flex min-w-0 flex-1 items-center gap-2 text-sm text-foreground" role="status">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
              <span className="tabular-nums">{Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')}</span>
              <span className="truncate text-muted-foreground">Français, darija ou anglais</span>
            </p>
            <button onClick={finishVoice} className={`${iconButton} bg-primary text-primary-foreground hover:bg-primary/90`} aria-label="Envoyer le message vocal"><Send className="h-5 w-5" /></button>
          </div>
        ) : (
          <form onSubmit={e => { e.preventDefault(); submit(); }} className="flex items-end gap-2">
            <textarea
              ref={inputRef} value={input} rows={1} dir="auto" disabled={voice !== 'off'} aria-label="Votre message"
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
              placeholder="Votre question…"
              // 16 px on touch screens: below that, iPhones zoom into the field.
              className="min-h-11 min-w-0 flex-1 resize-none rounded-2xl border border-border bg-background px-3.5 py-2.5 text-base leading-6 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary md:text-sm md:leading-6 touch:text-base"
            />
            {busy ? (
              <button type="button" onClick={() => request.current?.abort()} className={`${iconButton} bg-secondary text-foreground hover:bg-accent`} aria-label="Arrêter la réponse"><Square className="h-4 w-4 fill-current" /></button>
            ) : input.trim() || !canRecord() ? (
              <button type="submit" disabled={!input.trim() || voice !== 'off'} className={`${iconButton} bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50`} aria-label="Envoyer"><Send className="h-5 w-5" /></button>
            ) : (
              <button type="button" onClick={startVoice} disabled={voice !== 'off'} className={`${iconButton} bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50`} aria-label="Parler"><Mic className="h-5 w-5" /></button>
            )}
          </form>
        )}
      </footer>
    </section>
  );
}
