// Recording a voice note for the assistant. The recording is sent as the
// browser made it (Opus or AAC, about 4 KB per second): converting it to WAV
// first made it ten times bigger, which is what phones on 4G waited for.

export const MAX_RECORD_SECONDS = 60;
const BITS_PER_SECOND = 32_000; // plenty for speech

/** Recorder type → the format name the transcription service expects. */
const FORMATS: [mime: string, format: string][] = [
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/webm', 'webm'],
  ['audio/ogg;codecs=opus', 'ogg'],
  ['audio/mp4', 'm4a'], // iPhone and iPad
  ['audio/aac', 'aac'],
];

export type VoiceNote = { audio: string; format: string; seconds: number };

export function canRecord(): boolean {
  return typeof window !== 'undefined'
    && !!navigator.mediaDevices?.getUserMedia
    && typeof MediaRecorder !== 'undefined';
}

export function formatOf(mime: string): string {
  const base = mime.split(';')[0].trim().toLowerCase();
  return FORMATS.find(([m]) => m.split(';')[0] === base)?.[1] ?? 'webm';
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] || '');
    reader.onerror = () => reject(new Error('Enregistrement illisible.'));
    reader.readAsDataURL(blob);
  });
}

export class VoiceRecorder {
  private rec: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private cancelled = false;

  async start(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    // Cancelled while the browser was asking for the microphone.
    if (this.cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
    this.stream = stream;
    const mimeType = FORMATS.find(([m]) => MediaRecorder.isTypeSupported?.(m))?.[0];
    this.rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: BITS_PER_SECOND });
    this.rec.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start();
    this.startedAt = Date.now();
  }

  get elapsed(): number { return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0; }

  private release() {
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.rec = null;
  }

  cancel(): void {
    this.cancelled = true;
    if (this.rec && this.rec.state !== 'inactive') { this.rec.onstop = null; this.rec.stop(); }
    this.release();
  }

  /** Null when nothing worth sending was recorded (a tap by mistake). */
  async stop(): Promise<VoiceNote | null> {
    const rec = this.rec;
    if (!rec) return null;
    const seconds = this.elapsed;
    if (rec.state !== 'inactive') {
      await new Promise<void>(resolve => { rec.onstop = () => resolve(); rec.stop(); });
    }
    const mime = rec.mimeType || this.chunks[0]?.type || 'audio/webm';
    const blob = new Blob(this.chunks, { type: mime });
    this.release();
    if (seconds < 0.6 || !blob.size) return null;
    return { audio: await toBase64(blob), format: formatOf(mime), seconds };
  }
}
