// Voice helpers for the AI assistant — all free, browser-only:
// • recording a WhatsApp-style voice note, converted to a small 16 kHz mono
//   WAV that the edge function sends to a free audio-capable model;
// • the browser's own speech recognition, run alongside as a backup;
// • the browser's speech synthesis to read replies aloud.

const TARGET_RATE = 16000;

// Browser APIs that TypeScript's DOM lib does not type (prefixed / speech recognition).
type SpeechRecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  start(): void; stop(): void;
};
type VoiceWindow = Window & {
  MediaRecorder?: typeof MediaRecorder;
  webkitAudioContext?: typeof AudioContext;
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};
const vw = () => window as VoiceWindow;
export const MAX_RECORD_SECONDS = 60;

export function canRecord(): boolean {
  return typeof window !== 'undefined'
    && !!navigator.mediaDevices?.getUserMedia
    && typeof vw().MediaRecorder !== 'undefined';
}

export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

// ── WAV encoding ─────────────────────────────────────────────────────────────
function encodeWav(samples: Float32Array, rate: number): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

async function blobToWavBase64(blob: Blob): Promise<string> {
  const Ctx = vw().AudioContext || vw().webkitAudioContext!;
  const ctx: AudioContext = new Ctx();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const frames = Math.ceil(decoded.duration * TARGET_RATE);
    const off = new OfflineAudioContext(1, frames, TARGET_RATE);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const rendered = await off.startRendering();
    const wav = new Uint8Array(encodeWav(rendered.getChannelData(0), TARGET_RATE));
    let bin = '';
    for (let i = 0; i < wav.length; i += 0x8000) bin += String.fromCharCode(...wav.subarray(i, i + 0x8000));
    return btoa(bin);
  } finally {
    ctx.close().catch(() => {});
  }
}

// ── Recorder ─────────────────────────────────────────────────────────────────
export type VoiceRecording = { wavBase64: string; browserTranscript: string; seconds: number };

export class VoiceRecorder {
  private rec: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private recognition: SpeechRecognitionLike | null = null;
  private transcript = '';

  async start(lang: string) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    this.transcript = '';
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start();
    this.startedAt = Date.now();

    // Backup transcript from the browser (Chrome / Edge / Android / Safari).
    const SR = vw().SpeechRecognition || vw().webkitSpeechRecognition;
    if (SR) {
      try {
        this.recognition = new SR();
        this.recognition.lang = lang;
        this.recognition.continuous = true;
        this.recognition.interimResults = false;
        this.recognition.onresult = (e) => {
          let t = '';
          for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript + ' ';
          this.transcript = t.trim();
        };
        this.recognition.onerror = () => {};
        this.recognition.start();
      } catch { this.recognition = null; }
    }
  }

  get elapsed() { return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0; }

  private cleanup() {
    try { this.recognition?.stop(); } catch { /* ignore */ }
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
  }

  cancel() {
    if (this.rec && this.rec.state !== 'inactive') {
      this.rec.onstop = null;
      this.rec.stop();
    }
    this.cleanup();
    this.rec = null;
  }

  async stop(): Promise<VoiceRecording | null> {
    const rec = this.rec;
    if (!rec) return null;
    const seconds = this.elapsed;
    const blob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' }));
      rec.stop();
    });
    // give the browser recogniser a moment to deliver its last result
    await new Promise(r => setTimeout(r, 400));
    this.cleanup();
    this.rec = null;
    if (seconds < 0.6 || blob.size === 0) return null;
    return { wavBase64: await blobToWavBase64(blob), browserTranscript: this.transcript, seconds };
  }
}

// ── Text-to-speech ───────────────────────────────────────────────────────────
const ARABIC = /[؀-ۿ]/;

/** Rough language guess for picking a voice: Arabic script, English, else French. */
export function detectLang(text: string): 'ar' | 'en' | 'fr' {
  if (ARABIC.test(text)) return 'ar';
  const words = text.toLowerCase().match(/[a-zàâçéèêëîïôûùüÿœ']+/g) || [];
  const en = new Set(['the', 'and', 'is', 'are', 'you', 'we', 'have', 'with', 'for', 'this', 'price', 'stock', 'available', 'here', 'would', 'which', 'what']);
  const fr = new Set(['le', 'la', 'les', 'et', 'est', 'vous', 'nous', 'avec', 'pour', 'des', 'une', 'prix', 'disponible', 'voici', 'quel', 'quelle']);
  let e = 0, f = 0;
  for (const w of words) { if (en.has(w)) e++; if (fr.has(w)) f++; }
  return e > f ? 'en' : 'fr';
}

/** The language code used by the browser's speech recognition. */
export function recognitionLang(pref: 'auto' | 'fr' | 'ar' | 'en'): string {
  if (pref === 'ar') return 'ar-MA';
  if (pref === 'en') return 'en-US';
  if (pref === 'fr') return 'fr-FR';
  const nav = (navigator.language || 'fr-FR').toLowerCase();
  if (nav.startsWith('ar')) return 'ar-MA';
  if (nav.startsWith('en')) return 'en-US';
  return 'fr-FR';
}

/** Markdown / tags / codes out, so the voice reads only the sentence. */
export function speakableText(md: string): string {
  return md
    .replace(/\[QUOTE_DRAFT:[\s\S]*$/, '')
    .replace(/\[BARCODE:[^\]]+\]/g, '')
    .replace(/^\s*-?\s*Code\s*:\s*$/gim, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[*_#>`|]/g, '')
    .replace(/\bDH\b/gi, ' dirhams')
    .replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, '')
    .replace(/^\s*[-•]\s*/gm, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickVoice(lang: 'ar' | 'en' | 'fr'): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  const order = lang === 'ar' ? ['ar-MA', 'ar-SA', 'ar'] : lang === 'en' ? ['en-US', 'en-GB', 'en'] : ['fr-FR', 'fr-CA', 'fr'];
  for (const code of order) {
    const v = voices.find(v => v.lang?.toLowerCase().startsWith(code.toLowerCase()));
    if (v) return v;
  }
  return undefined;
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
}

export function speak(markdown: string, onEnd?: () => void) {
  if (!canSpeak()) return;
  const text = speakableText(markdown);
  if (!text) return;
  window.speechSynthesis.cancel();
  const lang = detectLang(text);
  const voice = pickVoice(lang);
  // Long replies: split by sentence, some engines stop after ~15 s otherwise.
  const parts = text.match(/[^.!?؟\n]+[.!?؟]?/g) || [text];
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p.trim());
    u.lang = voice?.lang || (lang === 'ar' ? 'ar-SA' : lang === 'en' ? 'en-US' : 'fr-FR');
    if (voice) u.voice = voice;
    u.rate = 1;
    if (i === parts.length - 1 && onEnd) { u.onend = onEnd; u.onerror = onEnd; }
    window.speechSynthesis.speak(u);
  });
}

// Voices load asynchronously in Chrome.
if (canSpeak()) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}
