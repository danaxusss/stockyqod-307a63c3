import { useState } from 'react';
import { btnPrimary, btnSecondary, btnSoft, fieldAuto, textArea } from '../../components/backoffice/BackOfficeUi';
import { useToast } from '../../context/ToastContext';
import { draftMessage, mailtoUrl, suggestedTemplate, TEMPLATE_LABELS, type Template } from '../../utils/leadLogic';
import { LeadsService, type LeadDetail, type RewriteMode } from '../../utils/leadsService';
import { buildWhatsAppShareUrl } from '../../utils/whatsappShare';
import type { RunLead } from './LeadPanel';

const REWRITES: Array<[RewriteMode, string]> = [['court', 'Plus court'], ['poli', 'Plus chaleureux'], ['francais', 'En français'], ['arabe', 'En arabe'], ['darija', 'En darija']];
const when = (value: string) => new Date(value).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * What was said to the client, and the next message. WhatsApp and the mail app
 * open with the message ready; the person presses send there.
 */
export function LeadMessages({ detail: { lead, messages }, busy, run }: { detail: LeadDetail; busy: boolean; run: RunLead }) {
  const { showToast } = useToast();
  const [channel, setChannel] = useState<'whatsapp' | 'email'>(lead.phone ? 'whatsapp' : 'email');
  const [template, setTemplate] = useState<Template>(() => suggestedTemplate(lead));
  const [arabic, setArabic] = useState(lead.language === 'ar');
  /** null = the ready-made text, still following the choices above. */
  const [edited, setEdited] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const text = edited ?? draftMessage(lead, template, arabic, channel);

  const rewrite = async (mode: RewriteMode) => {
    setWriting(true);
    try { setEdited(await LeadsService.rewrite(text, mode)); }
    catch (e) { showToast({ type: 'error', title: 'Message inchangé', message: (e as Error).message }); }
    finally { setWriting(false); }
  };
  const send = () => {
    // Opened at once: a browser blocks a window opened after waiting.
    if (channel === 'whatsapp') window.open(buildWhatsAppShareUrl(lead.phone, text), '_blank', 'noopener,noreferrer');
    else window.location.href = mailtoUrl(lead.email, lead.subject ? `Re: ${lead.subject.replace(/^re\s*:\s*/i, '')}` : 'Votre demande', text);
    void run(() => LeadsService.addMessage(lead.id, { channel, direction: 'out', message: text, with_quote: template === 'devis' || template === 'relance' }))
      .then(ok => { if (ok) { setEdited(null); setTemplate('libre'); } });
  };

  return (
    <div className="space-y-6">
      {messages.length > 0 && (
        <ol className="space-y-3" aria-label="Échanges">
          {messages.map(m => (
            <li key={m.id} className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-sm sm:max-w-md ${m.direction === 'out' ? 'ml-auto bg-primary/10' : 'border border-border'}`}>
              <p className="whitespace-pre-wrap break-words" dir="auto">{m.body}</p>
              <p className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{m.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}, {m.direction === 'out' ? 'ouvert' : 'reçu'} {when(m.sent_at)}</span>
                {m.direction === 'out' && <button className="min-h-8 underline hover:text-foreground" disabled={busy} onClick={() => void run(() => LeadsService.deleteMessage(lead.id, m.id), 'Message retiré')}>Pas envoyé</button>}
              </p>
            </li>
          ))}
        </ol>
      )}
      <section className="space-y-3">
        <h3 className="font-semibold">Écrire au client</h3>
        <div className="flex flex-wrap gap-2">
          <select className={fieldAuto} aria-label="Canal" value={channel} onChange={e => setChannel(e.target.value as typeof channel)}>
            <option value="whatsapp" disabled={!lead.phone}>WhatsApp</option><option value="email" disabled={!lead.email}>Email</option>
          </select>
          <select className={fieldAuto} aria-label="Type de message" value={template} onChange={e => { setTemplate(e.target.value as Template); setEdited(null); }}>
            {(Object.keys(TEMPLATE_LABELS) as Template[]).map(t => <option key={t} value={t} disabled={t === 'devis' && !lead.quote_id}>{TEMPLATE_LABELS[t]}</option>)}
          </select>
          <select className={fieldAuto} aria-label="Langue" value={arabic ? 'ar' : 'fr'} onChange={e => { setArabic(e.target.value === 'ar'); setEdited(null); }}><option value="fr">Français</option><option value="ar">Arabe</option></select>
        </div>
        <textarea className={textArea} rows={7} dir="auto" aria-label="Message" maxLength={3000} value={text} onChange={e => setEdited(e.target.value)} disabled={writing} />
        <div className="flex flex-wrap gap-2">{REWRITES.map(([mode, label]) => <button key={mode} className={btnSoft} disabled={writing || !text.trim()} onClick={() => void rewrite(mode)}>{label}</button>)}{writing && <span className="self-center text-xs text-muted-foreground" role="status">Réécriture…</span>}</div>
        {template === 'devis' && <p className="text-sm text-muted-foreground">Le PDF ne part pas tout seul : téléchargez-le depuis le devis et joignez-le au message.</p>}
        <button className={btnPrimary} disabled={busy || writing || !text.trim() || !(channel === 'whatsapp' ? lead.phone : lead.email)} onClick={send}>{channel === 'whatsapp' ? 'Ouvrir dans WhatsApp' : 'Ouvrir dans l’email'}</button>
        {!lead.phone && !lead.email && <p className="text-sm text-muted-foreground">Ajoutez un téléphone ou un email avec Modifier.</p>}
      </section>
      <section className="space-y-2 border-t border-border pt-4">
        {reply === null ? <button className={btnSecondary} onClick={() => setReply('')}>Noter une réponse WhatsApp du client</button> : (
          <form className="space-y-2" onSubmit={async e => { e.preventDefault(); if (await run(() => LeadsService.addMessage(lead.id, { channel: 'whatsapp', direction: 'in', message: reply }), 'Réponse notée')) setReply(null); }}>
            <textarea autoFocus className={textArea} rows={3} dir="auto" aria-label="Réponse du client" value={reply} onChange={e => setReply(e.target.value)} />
            <div className="flex gap-2"><button className={btnPrimary} disabled={busy || !reply.trim()}>Enregistrer</button><button type="button" className={btnSecondary} onClick={() => setReply(null)}>Annuler</button></div>
          </form>
        )}
        <p className="text-sm text-muted-foreground">Les réponses par email arrivent ici toutes seules, pas celles de WhatsApp.</p>
      </section>
    </div>
  );
}
