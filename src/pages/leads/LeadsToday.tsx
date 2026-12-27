import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Inbox, MailPlus, TriangleAlert } from 'lucide-react';
import { btnPrimary, btnSecondary, EmptyState, field, KpiTile, panel } from '../../components/backoffice/BackOfficeUi';
import { useToast } from '../../context/ToastContext';
import { LEADS_PATH } from '../../lib/navigation';
import { formatMoney } from '../../utils/format';
import { isSnoozed, leadValue, mailboxProblems, PERIODS, readerActive, SORTS, todayQueue, viewQueue } from '../../utils/leadLogic';
import { LeadsService, type Lead } from '../../utils/leadsService';
import { LeadPanel } from './LeadPanel';
import { LeadTags, leadTitle, type LeadsViewProps } from './leadsUi';

const shortDate = (value: string) => new Date(value).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

export function LeadsToday(props: LeadsViewProps) {
  const { data, onLead } = props;
  const { showToast } = useToast();
  /** One by one: leads passed over in this session. */
  const [focus, setFocus] = useState<{ skipped: string[]; current: string } | null>(null);
  // In the address, so that coming back from a lead finds the same list.
  const [params, setParams] = useSearchParams();
  const site = params.get('site') || '', period = params.get('periode') || '', sort = params.get('tri') || '';
  const choose = (key: string, chosen: string) => setParams(current => {
    if (chosen) current.set(key, chosen); else current.delete(key);
    return current;
  }, { replace: true });
  const value = (l: Lead) => leadValue(l, data.products, data.quote_totals);
  const all = useMemo(() => todayQueue(data.leads, data.settings), [data.leads, data.settings]);
  const queue = viewQueue(all, { site, period, sort }, value);
  // The chosen site stays in the choices once its last client is answered.
  const sites = [...new Set([site, ...all.flatMap(t => [t.lead.site, ...t.lead.other_sites])])].filter(Boolean).sort();
  const sum = (status: Lead['status']) => formatMoney(data.leads.filter(l => l.box === 'leads' && l.status === status).reduce((s, l) => s + value(l), 0));
  const waiting = queue.filter(t => t.urgent).length;
  const snoozed = data.leads.filter(l => isSnoozed(l));
  const failing = data.mailboxes.filter(m => mailboxProblems(m).length);
  const readerDown = data.mailboxes.some(m => m.enabled) && !readerActive(data.settings.reader_seen_at);
  const alert = readerDown ? 'Les boîtes mail ne sont plus lues : le lecteur est arrêté.'
    : failing.length === 1 ? `${failing[0].email} : ${mailboxProblems(failing[0])[0].text}`
      : failing.length ? `${failing.length} boîtes mail sont à vérifier.` : '';

  if (focus) {
    const next = (skipped: string[]) => {
      const task = queue.find(t => !skipped.includes(t.lead.id));
      setFocus(task ? { skipped, current: task.lead.id } : null);
      if (!task) showToast({ type: 'success', message: 'C’est fait. Vous avez vu toutes les demandes du jour.' });
    };
    const left = queue.filter(t => !focus.skipped.includes(t.lead.id)).length;
    const passed = [...focus.skipped, focus.current];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary px-4 py-2 text-primary-foreground">
          <strong className="text-sm">{left} restant{left > 1 ? 's' : ''}</strong>
          <span className="flex gap-2">
            <button className="min-h-10 rounded-lg border border-white/50 px-3.5 text-sm font-semibold hover:bg-white/10" onClick={() => setFocus(null)}>Quitter</button>
            <button className="min-h-10 rounded-lg bg-white px-3.5 text-sm font-semibold text-slate-900 hover:bg-white/90" onClick={() => next(passed)}>Suivant</button>
          </span>
        </div>
        <LeadPanel key={focus.current} id={focus.current} {...props} onGone={() => next(passed)} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {alert && (
        <Link to={`${LEADS_PATH}/reglages`} className="flex items-start gap-2 rounded-xl bg-amber-100 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span><strong>{alert}</strong> Voir les réglages</span>
        </Link>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiTile label="À traiter" value={sum('nouveau')} />
        <KpiTile label="Devis en attente" value={sum('devis')} />
        <KpiTile label="Gagné" value={sum('gagne')} />
      </div>
      {all.length === 0 ? (
        <div className={panel}>
          {data.mailboxes.length === 0
            ? <EmptyState icon={MailPlus} title="Aucune boîte mail reliée" hint="Reliez une première boîte pour que les demandes de vos clients arrivent ici."><Link className={btnPrimary} to={`${LEADS_PATH}/reglages`}>Relier une boîte</Link></EmptyState>
            : <EmptyState icon={CheckCircle2} title="Tout est traité" hint="Les prochaines demandes arriveront ici." />}
        </div>
      ) : (
        <section className={`${panel} overflow-hidden`} aria-label="À faire">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <h2 className="font-semibold">{!queue.length ? 'Aucun client' : waiting ? `${waiting} client${waiting > 1 ? 's attendent' : ' attend'} une réponse` : `${queue.length} action${queue.length > 1 ? 's' : ''} aujourd’hui`}</h2>
            {queue.length > 0 && <button className={btnPrimary} onClick={() => setFocus({ skipped: [], current: queue[0].lead.id })}>Traiter un par un</button>}
            <div className="grid basis-full grid-cols-2 gap-2 sm:flex">
              <select className={`${field} sm:w-auto`} aria-label="Filtrer par site" value={site} onChange={e => choose('site', e.target.value)}>
                <option value="">Tous les sites</option>
                {sites.map(s => <option key={s}>{s}</option>)}
              </select>
              <select className={`${field} sm:w-auto`} aria-label="Filtrer par date" value={period} onChange={e => choose('periode', e.target.value)}>
                <option value="">Toutes les dates</option>
                {Object.entries(PERIODS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <select className={`${field} col-span-2 sm:w-auto`} aria-label="Trier" value={sort || 'urgent'} onChange={e => choose('tri', e.target.value === 'urgent' ? '' : e.target.value)}>
                {Object.entries(SORTS).map(([id, label]) => <option key={id} value={id}>Trier : {label}</option>)}
              </select>
            </div>
          </div>
          {queue.length === 0 && (
            <EmptyState icon={Inbox} title="Aucun client avec ces filtres">
              <button className={btnSecondary} onClick={() => setParams({}, { replace: true })}>Tout afficher</button>
            </EmptyState>
          )}
          <ul className="divide-y divide-border">
            {queue.map(({ lead, why, urgent, action }) => (
              <li key={lead.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:flex-nowrap">
                <div className="min-w-0 flex-1 basis-full space-y-1 sm:basis-0">
                  <p className="flex flex-wrap items-baseline gap-x-2"><strong className="text-sm">{leadTitle(lead)}</strong><span className={`text-xs ${urgent ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}>{why}</span></p>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{lead.need || lead.subject}</p>
                  <LeadTags lead={lead} status={false} />
                </div>
                <span className="mr-auto whitespace-nowrap text-sm font-semibold tabular-nums sm:mr-0">{value(lead) ? formatMoney(value(lead)) : ''}</span>
                <Link to={`${LEADS_PATH}/liste?lead=${lead.id}`} aria-label={`${action} : ${leadTitle(lead)}`} className={btnSecondary}>{action}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {snoozed.length > 0 && (
        <section className={panel} aria-label="Reportés">
          <h2 className="border-b border-border px-4 py-3 font-semibold">Reportés</h2>
          <ul className="divide-y divide-border">
            {snoozed.map(lead => (
              <li key={lead.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span>{leadTitle(lead)}, {shortDate(lead.snoozed_until!)}</span>
                <button className={btnSecondary} onClick={async () => {
                  try { onLead((await LeadsService.update(lead.id, { snoozed_until: null })).lead); }
                  catch (e) { showToast({ type: 'error', title: 'Non enregistré', message: (e as Error).message }); }
                }}>Reprendre</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
