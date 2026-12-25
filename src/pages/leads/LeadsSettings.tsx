import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { btnDanger, btnPrimary, btnSecondary, checkbox, EmptyState, field, fieldLabel, panel, textArea } from '../../components/backoffice/BackOfficeUi';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { enablePush, isPushEnabled, pushSupported } from '../../tasks/lib/push';
import { mailboxProblems, readerActive, since } from '../../utils/leadLogic';
import { encryptPassword, LeadsService, type LeadMailbox, type SortedPreview } from '../../utils/leadsService';
import { detectProvider, provider, PROVIDERS } from '../../../supabase/functions/_shared/leads';
import { Tag, type LeadsViewProps } from './leadsUi';

export function LeadsSettings({ data, reload }: LeadsViewProps) {
  const [editing, setEditing] = useState<LeadMailbox | 'new' | null>(null);
  const { settings, mailboxes } = data;
  const active = readerActive(settings.reader_seen_at);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div><h2 className="font-semibold">Boîtes mail</h2><p className="text-sm text-muted-foreground">Stocky lit seulement : rien n’est modifié dans la boîte.</p></div>
          <button className={btnPrimary} disabled={!settings.reader_public_key} onClick={() => setEditing('new')}><Plus className="h-4 w-4" aria-hidden="true" />Relier une boîte</button>
        </div>
        {!active && (
          <p className="border-b border-border bg-amber-100 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
            {settings.reader_seen_at ? `Le lecteur ne répond plus depuis ${since(settings.reader_seen_at)}. Aucun nouvel email n’arrive.` : 'Le lecteur n’a pas encore démarré. Il doit tourner sur votre serveur avant de relier une boîte.'}
          </p>
        )}
        {mailboxes.length === 0 ? <EmptyState title="Aucune boîte reliée" /> : (
          <ul className="divide-y divide-border">
            {mailboxes.map(m => <MailboxRow key={m.id} mailbox={m} onEdit={() => setEditing(m)} />)}
          </ul>
        )}
      </section>
      <div className="space-y-5">
        <PhoneAlerts />
        <TryEmail />
        <Delays data={data} reload={reload} />
        {settings.reader_public_key && !active && <ResetReader reload={reload} />}
      </div>
      {editing && <MailboxDialog mailbox={editing === 'new' ? null : editing} data={data} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
    </div>
  );
}

function MailboxRow({ mailbox: m, onEdit }: { mailbox: LeadMailbox; onEdit: () => void }) {
  const problems = mailboxProblems(m), storage = m.health.storage;
  const read = since(m.last_checked_at);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm sm:flex-nowrap">
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        <p className="truncate font-medium">{m.email}</p>
        <p className="text-muted-foreground">{[provider(m.provider).name, m.site, storage && `${Math.floor((storage.used / storage.limit) * 100)} % de l’espace utilisé`].filter(Boolean).join(', ')}</p>
        {problems.length > 0 && (
          <ul className="mt-1.5 space-y-1.5">
            {problems.map(p => <li key={p.code}><strong className={p.level === 'error' ? 'text-destructive' : 'text-amber-700 dark:text-amber-300'}>{p.text}</strong> {p.fix}</li>)}
          </ul>
        )}
      </div>
      <span className="mr-auto sm:mr-0">
        {!m.enabled ? <Tag>En pause</Tag>
          : problems.length ? <Tag tone={problems[0].level === 'error' ? 'red' : 'amber'}>{problems[0].level === 'error' ? 'À réparer' : 'À surveiller'}</Tag>
            : m.last_checked_at ? <Tag tone="green">Lue {read === 'à l’instant' ? read : `il y a ${read}`}</Tag> : <Tag tone="amber">En attente</Tag>}
      </span>
      <button className={btnSecondary} aria-label={`Modifier ${m.email}`} onClick={onEdit}>Modifier</button>
    </li>
  );
}

/** New requests and lasting mailbox problems are pushed to the devices where this is on. */
function PhoneAlerts() {
  const { showToast } = useToast();
  const { currentUser } = useAuth();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { isPushEnabled().then(setOn, () => setOn(false)); }, []);
  const turnOn = async () => {
    try {
      if (currentUser && await enablePush(currentUser.id)) setOn(true);
      else showToast({ type: 'error', message: 'Autorisez les notifications de Stocky dans votre navigateur.' });
    } catch (e) { showToast({ type: 'error', message: (e as Error).message }); }
  };
  if (on === null) return null;
  return (
    <section className={`${panel} flex flex-wrap items-center justify-between gap-3 p-4`}>
      <div><h2 className="font-semibold">Alertes</h2><p className="text-sm text-muted-foreground">Une notification à chaque demande de prix, et quand une boîte est à réparer.</p></div>
      {on ? <Tag tone="green">Actives sur cet appareil</Tag> : pushSupported() ? <button className={btnSecondary} onClick={() => void turnOn()}>Activer ici</button> : <Tag>Indisponibles ici</Tag>}
    </section>
  );
}

function MailboxDialog({ mailbox, data, onClose, onSaved }: { mailbox: LeadMailbox | null; data: LeadsViewProps['data']; onClose: () => void; onSaved: () => Promise<void> }) {
  const { showToast } = useToast();
  const [values, setValues] = useState({
    email: mailbox?.email || '', provider: mailbox?.provider || '', imap_host: mailbox?.imap_host || '', username: mailbox?.username || '',
    site: mailbox?.site || '', company_id: mailbox?.company_id || '', enabled: mailbox?.enabled ?? true, scan_days: mailbox?.scan_days ?? 90,
  });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const set = (change: Partial<typeof values>) => setValues(v => ({ ...v, ...change }));
  const chosen = values.provider ? provider(values.provider) : null;

  const detect = async () => {
    const email = values.email.trim().toLowerCase(), domain = email.split('@')[1];
    if (!domain?.includes('.') || email === mailbox?.email) return;
    const local = detectProvider(email);
    if (local.id !== 'autre') { set({ provider: local.id }); return; }
    if (!values.site) set({ site: domain });
    try { set({ provider: await LeadsService.detectProvider(email) }); } catch { set({ provider: 'autre' }); }
  };
  const work = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setError('');
    try { await action(); showToast({ type: 'success', message: done }); await onSaved(); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const save = () => work(async () => {
    const key = data.settings.reader_public_key;
    if (password && !key) throw new Error('Démarrez d’abord le lecteur.');
    // Google shows its app passwords in groups of four letters.
    const typed = values.provider === 'gmail' ? password.replace(/\s/g, '') : password;
    await LeadsService.saveMailbox({
      ...values, id: mailbox?.id, email: values.email.trim(), company_id: values.company_id || null,
      ...(typed ? { secret: await encryptPassword(typed, key!) } : {}),
    });
  }, mailbox ? 'Boîte enregistrée' : 'Boîte reliée');

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{mailbox ? 'Modifier la boîte' : 'Relier une boîte'}</DialogTitle><DialogDescription>Le mot de passe est chiffré ici, dans votre navigateur. Seul votre lecteur peut l’ouvrir.</DialogDescription></DialogHeader>
        <form className="grid gap-3 sm:grid-cols-2" autoComplete="off" onSubmit={e => { e.preventDefault(); void save(); }}>
          <label className="sm:col-span-2"><span className={fieldLabel}>Adresse email</span><input required type="email" className={field} value={values.email} onChange={e => set({ email: e.target.value })} onBlur={() => void detect()} /></label>
          <label><span className={fieldLabel}>Fournisseur</span>
            <select required className={field} value={values.provider} onChange={e => set({ provider: e.target.value })}><option value="" disabled>Choisir</option>{PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </label>
          <label><span className={fieldLabel}>Site ou activité</span><input required className={field} placeholder="restonet.ma" value={values.site} onChange={e => set({ site: e.target.value })} /></label>
          {chosen && <p className="rounded-lg bg-secondary/70 px-3 py-2.5 text-sm sm:col-span-2">{chosen.help}</p>}
          {chosen?.imap && (
            <>
              {chosen.id === 'autre' && <label className="sm:col-span-2"><span className={fieldLabel}>Serveur IMAP</span><input required className={field} placeholder="imap.exemple.com" value={values.imap_host} onChange={e => set({ imap_host: e.target.value })} /></label>}
              <label className="sm:col-span-2"><span className={fieldLabel}>Mot de passe{mailbox ? ' (laisser vide pour ne pas le changer)' : ''}</span><input required={!mailbox} type="password" autoComplete="new-password" maxLength={150} className={field} value={password} onChange={e => setPassword(e.target.value)} /></label>
              <label><span className={fieldLabel}>Société des devis</span><select className={field} value={values.company_id} onChange={e => set({ company_id: e.target.value })}><option value="">À choisir à chaque devis</option>{data.companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              {!mailbox && <label><span className={fieldLabel}>Emails déjà reçus</span><select className={field} value={values.scan_days} onChange={e => set({ scan_days: Number(e.target.value) })}><option value={90}>Chercher sur 90 jours</option><option value={30}>Chercher sur 30 jours</option><option value={0}>Seulement les nouveaux</option></select></label>}
              {mailbox && <label className="flex items-center gap-2 self-end pb-2.5 text-sm"><input type="checkbox" className={checkbox} checked={values.enabled} onChange={e => set({ enabled: e.target.checked })} />Lire cette boîte</label>}
            </>
          )}
          {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
          <div className="flex flex-wrap justify-between gap-2 sm:col-span-2">
            <span className="flex gap-2">{chosen?.imap !== false && <button className={btnPrimary} disabled={busy}>{busy ? 'Enregistrement…' : mailbox ? 'Enregistrer' : 'Relier'}</button>}<button type="button" className={btnSecondary} onClick={onClose}>Annuler</button></span>
            {mailbox && (deleting
              ? <button type="button" className={btnDanger} disabled={busy} onClick={() => void work(() => LeadsService.deleteMailbox(mailbox.id), 'Boîte retirée')}>Confirmer le retrait</button>
              : <button type="button" className={btnSecondary} onClick={() => setDeleting(true)}>Retirer</button>)}
          </div>
          {deleting && <p className="text-sm text-muted-foreground sm:col-span-2">Ses leads restent. Pour arrêter la lecture un moment, décochez plutôt « Lire cette boîte ».</p>}
        </form>
      </DialogContent>
    </Dialog>
  );
}

const VERDICTS = { lead: ['green', 'Client'], verifier: ['amber', 'À vérifier'], ignored: ['neutral', 'Ignoré'] } as const;

function TryEmail() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<SortedPreview | null>(null);
  const run = async () => {
    setBusy(true); setError(''); setResult(null);
    try { setResult(await LeadsService.tryEmail(text)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className={`${panel} space-y-3 p-4`}>
      <div><h2 className="font-semibold">Tester le tri</h2><p className="text-sm text-muted-foreground">Collez un email : rien n’est enregistré.</p></div>
      <textarea className={textArea} rows={5} dir="auto" aria-label="Email à tester" maxLength={20000} value={text} onChange={e => setText(e.target.value)} />
      <button className={btnPrimary} disabled={busy || !text.trim()} onClick={() => void run()}>{busy ? 'Lecture…' : 'Trier'}</button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {result && (
        <div className="space-y-2 border-t border-border pt-3 text-sm" role="status">
          <p className="flex flex-wrap items-center gap-2"><Tag tone={VERDICTS[result.verdict][0]}>{VERDICTS[result.verdict][1]}</Tag><span className="text-muted-foreground">Sûr à {result.confidence} %. {result.reason}</span></p>
          {result.need && <p>{result.need}</p>}
          {[result.name, result.phone, result.city].some(Boolean) && <p className="text-muted-foreground">{[result.name, result.phone, result.city].filter(Boolean).join(', ')}</p>}
          {result.items.length > 0 && <ul className="list-disc pl-5">{result.items.map((item, i) => <li key={i}>{item.quantity} x {item.label}{item.barcode ? ` (${item.barcode})` : ''}</li>)}</ul>}
        </div>
      )}
    </section>
  );
}

function Delays({ data, reload }: Pick<LeadsViewProps, 'data' | 'reload'>) {
  const { showToast } = useToast();
  const [hours, setHours] = useState(data.settings.response_hours);
  const [days, setDays] = useState(data.settings.followup_days);
  const save = async () => {
    try { await LeadsService.saveSettings({ response_hours: hours, followup_days: days }); showToast({ type: 'success', message: 'Enregistré' }); await reload(); }
    catch (e) { showToast({ type: 'error', title: 'Non enregistré', message: (e as Error).message }); }
  };
  return (
    <form className={`${panel} space-y-3 p-4`} onSubmit={e => { e.preventDefault(); void save(); }}>
      <h2 className="font-semibold">Délais</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className={fieldLabel}>En retard après (heures)</span><input required type="number" min={1} max={72} className={field} value={hours || ''} onChange={e => setHours(Number(e.target.value))} /></label>
        <label><span className={fieldLabel}>Relancer un devis après (jours)</span><input required type="number" min={1} max={30} className={field} value={days || ''} onChange={e => setDays(Number(e.target.value))} /></label>
      </div>
      <button className={btnSecondary}>Enregistrer</button>
    </form>
  );
}

function ResetReader({ reload }: Pick<LeadsViewProps, 'reload'>) {
  const { showToast } = useToast();
  const [sure, setSure] = useState(false);
  const reset = async () => {
    try { await LeadsService.resetReader(); setSure(false); await reload(); }
    catch (e) { showToast({ type: 'error', title: 'Non enregistré', message: (e as Error).message }); }
  };
  return (
    <section className={`${panel} space-y-3 p-4`}>
      <div><h2 className="font-semibold">Nouveau serveur ?</h2><p className="text-sm text-muted-foreground">Si le lecteur a changé de serveur ou perdu sa clé, réinitialisez-le, puis ressaisissez le mot de passe de chaque boîte.</p></div>
      {sure ? <button className={btnDanger} onClick={() => void reset()}>Confirmer</button> : <button className={btnSecondary} onClick={() => setSure(true)}>Réinitialiser le lecteur</button>}
    </section>
  );
}
