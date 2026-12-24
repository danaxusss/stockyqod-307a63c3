import React, { useState, useRef, useEffect } from 'react';
import { X, Send, Loader2, ShoppingCart, FileText, ExternalLink, RotateCcw, Bot, Mic, Square, Volume2, VolumeX, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { useQuoteCart } from '../hooks/useQuoteCart';
import { useAuth } from '../hooks/useAuth';
import { useEscapeKey } from '../hooks/useShortcuts';
import { Product, Quote, QuoteItem, CustomerInfo } from '../types';
import { SupabaseQuotesService } from '../utils/supabaseQuotes';
import ReactMarkdown from 'react-markdown';
import { getToken } from '../utils/session';
import { supabase } from '@/integrations/supabase/client';
import { VoiceRecorder, canRecord, canSpeak, speak, stopSpeaking, recognitionLang, MAX_RECORD_SECONDS } from '../utils/voice';

type Msg = { role: 'user' | 'assistant'; content: string };
type CreatedQuote = { id: string; quoteNumber: string };

const CHAT_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-product-suggest`;

// ─── Parse QUOTE_DRAFT from AI response ──────────────────────────────────────
function extractQuoteDraft(content: string): { customer: CustomerInfo; items: { barcode: string; quantity: number; priceType: 'normal' | 'reseller' }[]; missing_products: string[]; notes: string } | null {
  const prefix = '[QUOTE_DRAFT:';
  const start = content.indexOf(prefix);
  if (start === -1) return null;
  const jsonStart = start + prefix.length;
  let depth = 0;
  let jsonEnd = -1;
  for (let i = jsonStart; i < content.length; i++) {
    if (content[i] === '{') depth++;
    else if (content[i] === '}') { depth--; if (depth === 0) { jsonEnd = i + 1; break; } }
  }
  if (jsonEnd === -1) return null;
  try { return JSON.parse(content.slice(jsonStart, jsonEnd)); } catch { return null; }
}

// Strip QUOTE_DRAFT block from displayed text
function stripQuoteDraft(content: string): string {
  const prefix = '[QUOTE_DRAFT:';
  const start = content.indexOf(prefix);
  if (start === -1) return content;
  const jsonStart = start + prefix.length;
  let depth = 0;
  let jsonEnd = -1;
  for (let i = jsonStart; i < content.length; i++) {
    if (content[i] === '{') depth++;
    else if (content[i] === '}') { depth--; if (depth === 0) { jsonEnd = i + 2; break; } } // +2 includes ']'
  }
  if (jsonEnd === -1) return content;
  return (content.slice(0, start) + content.slice(jsonEnd)).trim();
}

// ─── Stream helper ────────────────────────────────────────────────────────────
async function streamChat({
  messages, company_id, username, onDelta, onDone, onError,
}: {
  messages: Msg[];
  company_id?: string | null;
  username?: string;
  onDelta: (text: string) => void;
  onDone: () => void;
  onError: (err: string) => void;
}) {
  // The signed-in user's Supabase session, not the public key: the answer is
  // streamed, so this is a plain fetch rather than functions.invoke().
  const accessToken = (await supabase.auth.getSession().catch(() => null))?.data.session?.access_token;
  if (!accessToken) { onError('Session expirée : reconnectez-vous.'); return; }
  const resp = await fetch(CHAT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ messages, company_id, username, session_token: getToken() }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: 'Erreur réseau' }));
    onError(err.error || `Erreur ${resp.status}`);
    return;
  }
  if (!resp.body) { onError('No response body'); return; }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;
  let received = false;
  let failed = false;

  while (!done) {
    const { done: rd, value } = await reader.read();
    if (rd) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      let line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (!line.startsWith('data: ')) continue;
      const json = line.slice(6).trim();
      if (json === '[DONE]') { done = true; break; }
      try {
        const parsed = JSON.parse(json);
        // A model can fail after the answer has started.
        if (parsed.error) { failed = true; done = true; break; }
        const content = parsed.choices?.[0]?.delta?.content;
        if (content) { received = true; onDelta(content); }
      } catch { /* not a JSON event: skip it */ }
    }
  }
  if (failed || !received) {
    onError(received ? 'Réponse interrompue. Renvoyez votre message.' : "L'assistant n'a pas répondu. Réessayez.");
    return;
  }
  onDone();
}

// ─── Voice note → text (via the same edge function) ─────────
async function transcribe(wavBase64: string): Promise<string> {
  const accessToken = (await supabase.auth.getSession().catch(() => null))?.data.session?.access_token;
  if (!accessToken) throw new Error('Session expirée : reconnectez-vous.');
  const resp = await fetch(CHAT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ mode: 'transcribe', audio: wavBase64, session_token: getToken() }),
  });
  const out = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(out.error || `Erreur ${resp.status}`);
  return String(out.text || '').trim();
}

// ─── Product tag renderer ─────────────────────────────────────────────────────
function ProductMessage({
  content, products, canAdd, onAdd,
}: {
  content: string; products: Product[]; canAdd: boolean; onAdd: (barcode: string) => void;
}) {
  const cleaned = stripQuoteDraft(content);
  const parts = cleaned.split(/(\[BARCODE:[^\]]+\])/g);
  return (
    <div className="prose prose-sm dark:prose-invert max-w-none [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      {parts.map((part, i) => {
        const barcodeMatch = part.match(/^\[BARCODE:([^\]]+)\]$/);
        if (barcodeMatch) {
          const barcode = barcodeMatch[1];
          const product = products.find(p => p.barcode === barcode);
          if (product && canAdd) {
            return (
              <button key={i} onClick={() => onAdd(barcode)}
                className="inline-flex items-center gap-1.5 text-xs font-medium bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 rounded-lg px-2.5 py-1.5 hover:bg-emerald-200 dark:hover:bg-emerald-800 transition-colors border border-emerald-200 dark:border-emerald-700 my-1">
                <ShoppingCart className="h-3.5 w-3.5" />
                Ajouter au devis
              </button>
            );
          }
          return <span key={i} className="text-xs text-muted-foreground font-mono">({barcode})</span>;
        }
        return <ReactMarkdown key={i}>{part}</ReactMarkdown>;
      })}
    </div>
  );
}

// ─── Quote creation from draft ────────────────────────────────────────────────
async function createQuoteFromDraft(
  draft: ReturnType<typeof extractQuoteDraft> & {},
  products: Product[],
  currentUser: { username?: string; custom_seller_name?: string } | null
): Promise<Quote> {
  const items: QuoteItem[] = (draft.items || []).flatMap(item => {
    const product = products.find(p => p.barcode === item.barcode);
    if (!product) return [];
    const unitPrice = item.priceType === 'reseller' ? (product.reseller_price || product.price) : product.price;
    const qty = Math.max(1, item.quantity || 1);
    return [{
      id: crypto.randomUUID(),
      product,
      priceType: item.priceType || 'normal',
      marginPercentage: 0,
      finalPrice: unitPrice,
      addedAt: new Date(),
      unitPrice,
      quantity: qty,
      subtotal: unitPrice * qty,
      discount: 0,
    }] as QuoteItem[];
  });

  const totalAmount = items.reduce((sum, item) => sum + item.subtotal, 0);
  const quoteId = crypto.randomUUID();
  const year = new Date().getFullYear();
  const seq = String(Date.now()).slice(-5);
  const quoteNumber = `DEV-IA-${year}-${seq}`;

  // Build notes: include missing products if any
  let notes = draft.notes || '';
  if (draft.missing_products && draft.missing_products.length > 0) {
    const missingStr = draft.missing_products.join(', ');
    const missingNote = `⚠️ Produits non trouvés dans le catalogue : ${missingStr}.`;
    notes = notes ? `${notes}\n${missingNote}` : missingNote;
  }

  const sellerName = currentUser?.custom_seller_name || currentUser?.username || 'IA';
  const customer: CustomerInfo = { ...draft.customer, salesPerson: sellerName };

  const quote: Quote = {
    id: quoteId,
    quoteNumber,
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'draft',
    customer,
    items,
    totalAmount,
    notes: notes || undefined,
  };

  await SupabaseQuotesService.saveQuote(quote);
  return quote;
}

// ─── Main Widget ──────────────────────────────────────────────────────────────
export function AIChatWidget({ embedded = false, onClose }: { embedded?: boolean; onClose?: () => void } = {}) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  useEscapeKey(() => embedded ? onClose?.() : setIsOpen(false), embedded || isOpen);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isCreatingQuote, setIsCreatingQuote] = useState(false);
  const [createdQuote, setCreatedQuote] = useState<CreatedQuote | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // ── voice ──
  const recorderRef = useRef<VoiceRecorder | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(() => localStorage.getItem('ai-voice-autospeak') === '1');
  const voiceSupported = canRecord();
  const ttsSupported = canSpeak();
  const { state } = useAppContext();
  const { addToCart } = useQuoteCart();
  const { canCreateQuote, companyId, currentUser } = useAuth();

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (isOpen) setTimeout(() => inputRef.current?.focus(), 100);
  }, [isOpen]);

  const handleAddToQuote = (barcode: string) => {
    const product = state.products.find(p => p.barcode === barcode);
    if (product) addToCart(product, 'normal', 0);
  };

  const resetChat = () => {
    stopSpeaking();
    setSpeakingIdx(null);
    setMessages([]);
    setCreatedQuote(null);
  };

  // Stop recording / speaking when the panel closes or unmounts.
  useEffect(() => () => { recorderRef.current?.cancel(); stopSpeaking(); }, []);
  useEffect(() => {
    if (!embedded && !isOpen) { recorderRef.current?.cancel(); setIsRecording(false); stopSpeaking(); setSpeakingIdx(null); }
  }, [isOpen, embedded]);

  // Recording timer + auto-stop at the limit.
  useEffect(() => {
    if (!isRecording) return;
    const t = setInterval(() => {
      const s = recorderRef.current?.elapsed ?? 0;
      setRecSeconds(s);
      if (s >= MAX_RECORD_SECONDS) finishRecording();
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording]);

  const toggleAutoSpeak = () => {
    const next = !autoSpeak;
    setAutoSpeak(next);
    localStorage.setItem('ai-voice-autospeak', next ? '1' : '0');
    if (!next) { stopSpeaking(); setSpeakingIdx(null); }
  };

  const speakMessage = (idx: number, content: string) => {
    if (speakingIdx === idx) { stopSpeaking(); setSpeakingIdx(null); return; }
    setSpeakingIdx(idx);
    speak(content, () => setSpeakingIdx(cur => (cur === idx ? null : cur)));
  };

  const startRecording = async () => {
    if (isRecording || isLoading || isTranscribing) return;
    stopSpeaking(); setSpeakingIdx(null);
    const rec = new VoiceRecorder();
    try {
      await rec.start(recognitionLang('auto'));
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: '❌ Micro inaccessible : autorisez le microphone dans le navigateur.' }]);
      return;
    }
    recorderRef.current = rec;
    setRecSeconds(0);
    setIsRecording(true);
  };

  const cancelRecording = () => {
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setIsRecording(false);
  };

  const finishRecording = async () => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    setIsRecording(false);
    setIsTranscribing(true);
    try {
      const result = await rec.stop();
      if (!result) return;
      let text = '';
      try {
        text = await transcribe(result.wavBase64);
      } catch (e) {
        // Server transcription failed: fall back to the browser's own.
        text = result.browserTranscript;
        if (!text) throw e;
      }
      if (!text) text = result.browserTranscript;
      if (!text) {
        setMessages(prev => [...prev, { role: 'assistant', content: "🎤 Je n'ai rien entendu, réessayez." }]);
        return;
      }
      await send(text, true);
    } catch (e) {
      setMessages(prev => [...prev, { role: 'assistant', content: `❌ ${e instanceof Error ? e.message : 'Message vocal non compris.'}` }]);
    } finally {
      setIsTranscribing(false);
    }
  };

  const send = async (override?: string, viaVoice = false) => {
    const text = (override ?? input).trim();
    if (!text || isLoading) return;
    const userMsg: Msg = { role: 'user', content: text };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    if (override === undefined) setInput('');
    setIsLoading(true);

    let assistantSoFar = '';
    const upsert = (chunk: string) => {
      assistantSoFar += chunk;
      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (last?.role === 'assistant') {
          return prev.map((m, i) => i === prev.length - 1 ? { ...m, content: assistantSoFar } : m);
        }
        return [...prev, { role: 'assistant', content: assistantSoFar }];
      });
    };

    const done = async () => {
      setIsLoading(false);
      // Read the answer aloud (WhatsApp-style) after a voice note, or always when enabled.
      if ((viaVoice || autoSpeak) && ttsSupported && assistantSoFar) {
        const idx = newMessages.length; // index of the assistant reply
        setSpeakingIdx(idx);
        speak(assistantSoFar, () => setSpeakingIdx(cur => (cur === idx ? null : cur)));
      }
      // Detect quote draft in completed response
      const draft = extractQuoteDraft(assistantSoFar);
      if (draft) {
        setIsCreatingQuote(true);
        try {
          const quote = await createQuoteFromDraft(draft, state.products, currentUser);
          setCreatedQuote({ id: quote.id, quoteNumber: quote.quoteNumber });
        } catch (e) {
          console.error('Failed to create quote from draft:', e);
          setMessages(prev => [...prev, {
            role: 'assistant',
            content: '❌ Erreur lors de la création du devis. Veuillez réessayer.',
          }]);
        } finally {
          setIsCreatingQuote(false);
        }
      }
    };

    try {
      await streamChat({
        // Our own error notes are not part of the conversation.
        messages: newMessages.filter(m => !m.content.startsWith('❌')),
        company_id: companyId,
        username: currentUser?.username,
        onDelta: upsert,
        onDone: done,
        onError: (err) => {
          setMessages(prev => [...prev, { role: 'assistant', content: `❌ ${err}` }]);
          setIsLoading(false);
        },
      });
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: '❌ Connexion interrompue. Réessayez.' }]);
      setIsLoading(false);
    }
  };

  const showPanel = embedded || isOpen;

  return (
    <>
      {/* Floating button — only when not embedded */}
      {!embedded && !isOpen && (
        <div className="fixed bottom-6 right-6 z-40">
          <button onClick={() => setIsOpen(true)}
            className="relative flex items-center justify-center w-12 h-12 bg-primary hover:bg-primary/90 text-white rounded-full shadow-lg hover:shadow-xl transition-all duration-200 transform hover:scale-105"
            title="Assistant IA">
            <Bot className="h-6 w-6" />
          </button>
        </div>
      )}

      {/* Chat panel */}
      {showPanel && (
        <div className={embedded
          ? "h-full flex flex-col bg-background"
          : "fixed bottom-0 left-0 right-0 sm:bottom-6 sm:right-6 sm:left-auto z-50 w-full sm:w-[420px] max-h-[85vh] sm:max-h-[600px] bg-background border border-border sm:rounded-2xl rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"}>
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-primary text-primary-foreground shrink-0">
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5" />
              <div>
                <span className="font-semibold text-sm">Assistant IA</span>
                <span className="text-[10px] opacity-70 ml-2">Produits & Devis</span>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {ttsSupported && (
                <button onClick={toggleAutoSpeak} className="hover:bg-primary/80 rounded p-1"
                  title={autoSpeak ? 'Lecture vocale automatique : activée' : 'Lecture vocale automatique : désactivée'}>
                  {autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5 opacity-70" />}
                </button>
              )}
              {messages.length > 0 && (
                <button onClick={resetChat} className="hover:bg-primary/80 rounded p-1" title="Nouvelle conversation">
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
              <button onClick={() => embedded ? onClose?.() : setIsOpen(false)} className="hover:bg-primary/80 rounded p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Created quote banner */}
          {createdQuote && (
            <div className="shrink-0 px-3 py-2 bg-emerald-500/10 border-b border-emerald-500/20 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-medium">
                <FileText className="h-3.5 w-3.5" />
                <span>Devis {createdQuote.quoteNumber} créé</span>
              </div>
              <button
                onClick={() => { navigate(`/quote-cart/${createdQuote.id}`); setIsOpen(false); }}
                className="flex items-center gap-1 text-xs bg-emerald-500 hover:bg-emerald-600 text-white px-2.5 py-1 rounded-lg transition-colors font-medium">
                <ExternalLink className="h-3 w-3" />
                Voir le devis
              </button>
            </div>
          )}

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-[320px]">
            {messages.length === 0 && (
              <div className="text-center text-muted-foreground text-sm mt-6 px-4 space-y-3">
                <Bot className="h-10 w-10 mx-auto opacity-30" />
                <div>
                  <p className="font-medium text-foreground">Que puis-je faire pour vous ?</p>
                </div>
                <div className="text-left space-y-1.5">
                  {[
                    '🔍 Trouver un produit : « machine à café 6 tasses »',
                    '📋 Créer un devis : « devis pour 2 frigos Samsung et 3 TV »',
                  ].map((tip, i) => (
                    <button key={i} onClick={() => setInput(tip.split(':')[1].trim().replace(/«|»/g, '').trim())}
                      className="w-full text-left text-xs bg-secondary hover:bg-accent rounded-lg px-3 py-2 transition-colors text-foreground">
                      {tip}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div dir="auto" className={`max-w-[92%] rounded-xl px-3 py-2 text-sm ${
                  msg.role === 'user'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-foreground'
                }`}>
                  {msg.role === 'assistant' ? (
                    <>
                      <ProductMessage
                        content={msg.content}
                        products={state.products}
                        canAdd={canCreateQuote()}
                        onAdd={handleAddToQuote}
                      />
                      {ttsSupported && !(isLoading && i === messages.length - 1) && !msg.content.startsWith('❌') && (
                        <button onClick={() => speakMessage(i, msg.content)}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                          title={speakingIdx === i ? 'Arrêter la lecture' : 'Écouter'}>
                          {speakingIdx === i ? <Square className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                          {speakingIdx === i ? 'Arrêter' : 'Écouter'}
                        </button>
                      )}
                    </>
                  ) : msg.content}
                </div>
              </div>
            ))}

            {(isLoading && messages[messages.length - 1]?.role !== 'assistant') && (
              <div className="flex justify-start">
                <div className="bg-muted rounded-xl px-3 py-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                </div>
              </div>
            )}

            {isTranscribing && (
              <div className="flex justify-end">
                <div className="bg-primary/20 rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Transcription du message vocal…
                </div>
              </div>
            )}

            {isCreatingQuote && (
              <div className="flex justify-start">
                <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-emerald-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Création du devis en cours…
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="border-t border-border p-3 shrink-0">
            {isRecording ? (
              <div className="flex items-center gap-2">
                <button type="button" onClick={cancelRecording} title="Annuler"
                  className="text-muted-foreground hover:text-destructive rounded-lg p-2 transition-colors">
                  <Trash2 className="h-4 w-4" />
                </button>
                <div className="flex-1 flex items-center gap-2 text-sm rounded-lg border border-red-500/40 bg-red-500/5 px-3 py-2 text-foreground">
                  <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
                  <span className="tabular-nums">
                    {Math.floor(recSeconds / 60)}:{String(Math.floor(recSeconds % 60)).padStart(2, '0')}
                  </span>
                  <span className="text-xs text-muted-foreground truncate">Parlez… (FR / عربية / EN)</span>
                </div>
                <button type="button" onClick={finishRecording} title="Envoyer le message vocal"
                  className="bg-primary hover:bg-primary/90 text-primary-foreground rounded-full p-2 transition-colors">
                  <Send className="h-4 w-4" />
                </button>
              </div>
            ) : (
            <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex gap-2">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={voiceSupported ? 'Écrivez ou appuyez sur 🎤…' : 'Produits, devis client…'}
                dir="auto"
                className="flex-1 text-sm rounded-lg border border-border bg-background px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary text-foreground"
                disabled={isLoading || isCreatingQuote || isTranscribing}
              />
              {voiceSupported && !input.trim() ? (
                <button type="button" onClick={startRecording} disabled={isLoading || isCreatingQuote || isTranscribing}
                  title="Message vocal"
                  className="bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground rounded-full p-2 transition-colors">
                  <Mic className="h-4 w-4" />
                </button>
              ) : (
                <button type="submit" disabled={isLoading || isCreatingQuote || isTranscribing || !input.trim()}
                  className="bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground rounded-lg p-2 transition-colors">
                  <Send className="h-4 w-4" />
                </button>
              )}
            </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}

