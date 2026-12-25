import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, Pencil, Phone } from 'lucide-react';
import { btnPrimary, btnSecondary, EmptyState, field, fieldAuto, fieldLabel, LoadingState, panel, textArea } from '../../components/backoffice/BackOfficeUi';
import { useToast } from '../../context/ToastContext';
import { agentName, handOffMessage, isSnoozed, STATUS_LABELS } from '../../utils/leadLogic';
import { LeadsService, type LeadChanges, type LeadDetail, type LeadStatus } from '../../utils/leadsService';
import { buildWhatsAppShareUrl, normalizeWhatsAppPhone } from '../../utils/whatsappShare';
import { LeadMessages } from './LeadMessages';
import { LeadQuote } from './LeadQuote';
import { LostReasonDialog } from './LostReasonDialog';
import { LeadTags, leadTitle, type LeadsViewProps } from './leadsUi';

/** Runs a change on the server and shows its answer; true when it worked. */
export type RunLead = (change: () => Promise<LeadDetail>, done?: string) => Promise<boolean>;

export function LeadPanel({ id, data, onLead, onGone }: LeadsViewProps & { id: string; onGone: () => void }) {
  const { showToast } = useToast();
  const [detail, setDetail] = useState<LeadDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'demande' | 'messages'>('demande');
  const [editing, setEditing] = useState(false);
  const [losing, setLosing] = useState(false);
  const [reads, setReads] = useState(0);

  // Read again when the list shows something newer (the client wrote back).
  const listed = data.leads.find(l => l.id === id);
  const newest = `${listed?.last_inbound_at ?? ''}`;
  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    try {
      const fresh = await LeadsService.get(id);
      if (isCurrent()) { setDetail(fresh); setError(''); }
    } catch (e) { if (isCurrent()) setError((e as Error).message); }
  }, [id]);
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load, newest]);

  const run: RunLead = useCallback(async (change, done) => {
    setBusy(true);
    try {
      const fresh = await change();
      setDetail(fresh);
      onLead(fresh.lead);
      if (done) showToast({ type: 'success', message: done });
      return true;
    } catch (e) {
      showToast({ type: 'error', title: 'Non enregistré', message: (e as Error).message });
      return false;
    } finally { setBusy(false); }
  }, [onLead, showToast]);

  if (!detail) return <div className={panel}>{error ? <EmptyState title="Ce lead ne s’affiche pas" hint={error}><button className={btnPrimary} onClick={() => { setError(''); void load(); }}>Réessayer</button></EmptyState> : <LoadingState label="Chargement du lead…" />}</div>;

  const { lead } = detail;
  const save = (values: LeadChanges, done?: string) => run(() => LeadsService.update(id, values), done);
  const drop = async () => {
    setBusy(true);
    try {
      await LeadsService.ignore(id);
      onLead(lead, true);
      showToast({ type: 'success', message: 'Écarté. La ligne reste 30 jours dans Ignorés.' });
      onGone();
    } catch (e) { showToast({ type: 'error', title: 'Non enregistré', message: (e as Error).message }); setBusy(false); }
  };
  const snooze = (days: number) => {
    const until = new Date();
    until.setDate(until.getDate() + days);
    until.setHours(8, 0, 0, 0);
    void save({ snoozed_until: until.toISOString() }, 'Reporté');
  };
  const agent = data.agents.find(a => a.id === lead.assigned_user_id);
  const phone = normalizeWhatsAppPhone(lead.phone);

  return (
    <article className={`${panel} overflow-hidden`} aria-label={leadTitle(lead)} aria-busy={busy}>
      <header className="space-y-3 border-b border-border px-4 pt-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <h2 className="text-xl font-bold leading-tight">{leadTitle(lead)}</h2>
            <p className="text-sm text-muted-foreground">{[lead.city, lead.lead_number, `reçu le ${new Date(lead.received_at).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`].filter(Boolean).join(' · ')}</p>
            <LeadTags lead={lead} status={false} />
          </div>
          <div className="flex flex-wrap gap-2">
            {phone && <a className={btnSecondary} href={`tel:+${phone}`}><Phone className="h-4 w-4" aria-hidden="true" />{lead.phone}</a>}
            <button className={btnSecondary} onClick={() => setEditing(!editing)} aria-expanded={editing}><Pencil className="h-4 w-4" aria-hidden="true" />Modifier</button>
          </div>
        </div>
        {lead.box === 'verifier' ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-100 px-3.5 py-3 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
            <span><strong>L’IA hésite.</strong> {lead.reason}</span>
            <span className="flex flex-wrap gap-2">
              <button className={btnPrimary} disabled={busy} onClick={() => void save({ box: 'leads' }, 'Ajouté aux leads')}>C’est un client</button>
              <button className={`${btnSecondary} text-foreground`} disabled={busy} onClick={() => void drop()}>Pas un client</button>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <label className="flex items-center gap-2 text-sm"><span className="text-muted-foreground">Statut</span>
              <select className={fieldAuto} value={lead.status} disabled={busy} onChange={e => { const status = e.target.value as LeadStatus; if (status === 'perdu') setLosing(true); else void save({ status }); }}>
                {(Object.keys(STATUS_LABELS) as LeadStatus[]).map(s => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
              </select>
            </label>
            {isSnoozed(lead)
              ? <button className={btnSecondary} disabled={busy} onClick={() => void save({ snoozed_until: null })}>Reprendre maintenant</button>
              : <select className={fieldAuto} aria-label="Reporter" value="" disabled={busy} onChange={e => snooze(Number(e.target.value))}>
                <option value="" disabled>Reporter</option><option value={1}>Demain matin</option><option value={3}>Dans 3 jours</option><option value={7}>Dans une semaine</option>
              </select>}
            {!lead.quote_id && <button className={btnSecondary} disabled={busy} onClick={() => void drop()}>Pas un client</button>}
            {lead.status === 'perdu' && lead.lost_reason && <span className="self-center text-sm text-muted-foreground">{lead.lost_reason}</span>}
          </div>
        )}
        <div role="tablist" className="flex gap-1">
          {([['demande', 'Demande et devis'], ['messages', `Messages${detail.messages.length ? ` ${detail.messages.length}` : ''}`]] as const).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`min-h-11 border-b-2 px-3 text-sm ${tab === key ? 'border-primary font-semibold text-primary' : 'border-transparent font-medium text-muted-foreground hover:text-foreground'}`}>{label}</button>
          ))}
        </div>
      </header>

      <div className="space-y-6 px-4 py-5 sm:px-5">
        {editing && <EditClient key={lead.id} detail={detail} busy={busy} onSave={async values => { if (await save(values, 'Enregistré')) setEditing(false); }} onCancel={() => setEditing(false)} />}
        {tab === 'demande' ? (
          <>
            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-8">
              <section className="space-y-2">
                <h3 className="font-semibold">Ce qu’il demande</h3>
                <p className="text-sm">{lead.need || lead.subject}</p>
                {!lead.quote_id && lead.items.every(i => !i.barcode && !i.name) && <button className={btnSecondary} disabled={busy} onClick={() => void run(() => LeadsService.reread(id), 'Email relu').then(read => { if (read) setReads(n => n + 1); })}>{busy ? 'Un instant…' : 'Relire l’email avec l’IA'}</button>}
                {lead.missing.length > 0 && <p className="text-sm text-muted-foreground">À demander : {lead.missing.join(', ')}</p>}
                <details className="text-sm">
                  <summary className="min-h-8 cursor-pointer font-medium text-primary">Lire l’email d’origine</summary>
                  <div className="mt-2 rounded-lg bg-secondary/60 p-3">
                    <p className="mb-2 font-medium">{lead.subject || 'Sans objet'}</p>
                    <p className="whitespace-pre-wrap break-words" dir="auto">{lead.body}</p>
                  </div>
                </details>
              </section>
              <div className="space-y-4">
                <section className="space-y-2">
                  <h3 className="font-semibold">Confier à un agent</h3>
                  <p className="text-sm text-muted-foreground">L’agent reçoit le client sur WhatsApp. Il n’a pas accès aux leads.</p>
                  <div className="flex flex-wrap gap-2">
                    <select className={fieldAuto} aria-label="Agent" value={lead.assigned_user_id || ''} disabled={busy} onChange={e => void save({ assigned_user_id: e.target.value || null })}>
                      <option value="">Personne</option>
                      {data.agents.map(a => <option key={a.id} value={a.id}>{agentName(a)}</option>)}
                    </select>
                    {agent && (agent.phone
                      ? <a className={btnSecondary} target="_blank" rel="noopener noreferrer" href={buildWhatsAppShareUrl(agent.phone, handOffMessage(lead, detail.products))}>Lui envoyer sur WhatsApp</a>
                      : <span className="self-center text-sm text-muted-foreground">Pas de téléphone. <Link className="text-primary underline" to="/admin/users">L’ajouter</Link></span>)}
                  </div>
                </section>
                {(lead.phone || lead.email) && <button className={btnPrimary} onClick={() => setTab('messages')}><Mail className="h-4 w-4" aria-hidden="true" />Répondre au client</button>}
              </div>
            </div>
            <LeadQuote key={`${lead.id}-${lead.quote_id}-${reads}`} detail={detail} data={data} busy={busy} run={run} />
          </>
        ) : <LeadMessages key={lead.id} detail={detail} busy={busy} run={run} />}
      </div>
      {losing && <LostReasonDialog name={leadTitle(lead)} onClose={() => setLosing(false)} onChoose={reason => { setLosing(false); void save({ status: 'perdu', lost_reason: reason }); }} />}
    </article>
  );
}

function EditClient({ detail: { lead }, busy, onSave, onCancel }: { detail: LeadDetail; busy: boolean; onSave: (values: LeadChanges) => void; onCancel: () => void }) {
  const [values, setValues] = useState({ name: lead.name, phone: lead.phone, email: lead.email, city: lead.city, need: lead.need });
  const set = (key: keyof typeof values) => (e: { target: { value: string } }) => setValues(v => ({ ...v, [key]: e.target.value }));
  return (
    <form className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); onSave(values); }}>
      {([['name', 'Nom', 'text'], ['phone', 'Téléphone', 'tel'], ['email', 'Email', 'email'], ['city', 'Ville', 'text']] as const).map(([key, label, type]) => (
        <label key={key}><span className={fieldLabel}>{label}</span><input className={field} type={type} value={values[key]} onChange={set(key)} /></label>
      ))}
      <label className="sm:col-span-2"><span className={fieldLabel}>Besoin</span><textarea className={textArea} rows={2} maxLength={500} value={values.need} onChange={set('need')} /></label>
      <div className="flex gap-2 sm:col-span-2"><button className={btnPrimary} disabled={busy}>Enregistrer</button><button type="button" className={btnSecondary} onClick={onCancel}>Annuler</button></div>
    </form>
  );
}
