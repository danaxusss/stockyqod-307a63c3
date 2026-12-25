import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Columns3, Inbox, List, Search } from 'lucide-react';
import { btnSecondary, EmptyState, field, fieldAuto, panel } from '../../components/backoffice/BackOfficeUi';
import { useToast } from '../../context/ToastContext';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { formatMoney } from '../../utils/format';
import { agentName, hasReplied, isLate, leadValue, since, STATUS_LABELS } from '../../utils/leadLogic';
import { LeadsService, type Lead, type LeadStatus } from '../../utils/leadsService';
import { LeadPanel } from './LeadPanel';
import { LostReasonDialog } from './LostReasonDialog';
import { LeadTags, leadTitle, Waiting, type LeadsViewProps } from './leadsUi';

const SEGMENTS: Array<{ id: string; label: string; has: (l: Lead) => boolean }> = [
  { id: 'traiter', label: 'À traiter', has: l => l.box === 'leads' && l.status === 'nouveau' },
  { id: 'cours', label: 'En cours', has: l => l.box === 'leads' && (l.status === 'discussion' || l.status === 'devis') },
  { id: 'finis', label: 'Terminés', has: l => l.box === 'leads' && (l.status === 'gagne' || l.status === 'perdu') },
  { id: 'verifier', label: 'À vérifier', has: l => l.box === 'verifier' },
];
const IGNORED = 'ignores';
const CATEGORY_LABELS: Record<string, string> = {
  fournisseur: 'Fournisseur', publicite: 'Publicité', facture: 'Facture', candidature: 'Candidature', notification: 'Notification', personnel: 'Personnel',
};
const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function LeadsList(props: LeadsViewProps) {
  const { data, reload, onLead } = props;
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const wide = useMediaQuery('(min-width: 1024px)');
  const selected = params.get('lead');
  const opened = data.leads.find(l => l.id === selected);
  const [segment, setSegment] = useState(() => SEGMENTS.find(s => opened && s.has(opened))?.id || 'traiter');
  const [pipeline, setPipeline] = useState(false);
  const [site, setSite] = useState('');
  const [query, setQuery] = useState('');
  const [losing, setLosing] = useState<Lead | null>(null);
  const [rescuing, setRescuing] = useState('');

  const select = (id: string | null) => setParams(id ? { lead: id } : {}, { replace: wide });
  const sites = useMemo(() => [...new Set(data.leads.map(l => l.site).filter(Boolean))].sort(), [data.leads]);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const matching = data.leads.filter(l => {
    if (site && l.site !== site && !l.other_sites.includes(site)) return false;
    const text = fold([l.name, l.need, l.city, l.phone, l.phone.replace(/\D/g, ''), l.email, l.site, l.subject, l.lead_number, ...l.items.map(i => i.label)].join(' '));
    return words.every(w => text.includes(w));
  });
  const shown = matching.filter(l => (words.length ? true : SEGMENTS.find(s => s.id === segment)?.has(l)))
    .sort((a, b) => Number(hasReplied(b)) - Number(hasReplied(a)) || Number(isLate(b, data.settings)) - Number(isLate(a, data.settings)) || b.received_at.localeCompare(a.received_at));

  const move = async (lead: Lead, status: LeadStatus, lost_reason?: string) => {
    try { onLead((await LeadsService.update(lead.id, { status, ...(lost_reason ? { lost_reason } : {}) })).lead); }
    catch (e) { showToast({ type: 'error', title: 'Non enregistré', message: (e as Error).message }); }
  };
  const rescue = async (id: string) => {
    setRescuing(id);
    try {
      const { id: leadId } = await LeadsService.rescue(id);
      await reload();
      setSegment('traiter');
      select(leadId);
    } catch (e) { showToast({ type: 'error', title: 'Non enregistré', message: (e as Error).message }); }
    finally { setRescuing(''); }
  };

  const detail = selected && <LeadPanel key={selected} id={selected} {...props} onGone={() => select(null)} />;
  if (!wide && detail) {
    return (
      <div className="space-y-3">
        <button className={btnSecondary} onClick={() => select(null)}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Tous les leads</button>
        {detail}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input type="search" className={`${field} pl-9`} aria-label="Chercher un lead" placeholder="Client, ville, téléphone, produit" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <select className={fieldAuto} aria-label="Filtrer par site" value={site} onChange={e => setSite(e.target.value)}>
          <option value="">Tous les sites</option>
          {sites.map(s => <option key={s}>{s}</option>)}
        </select>
        <button className={btnSecondary} onClick={() => { setPipeline(!pipeline); select(null); }}>
          {pipeline ? <List className="h-4 w-4" aria-hidden="true" /> : <Columns3 className="h-4 w-4" aria-hidden="true" />}{pipeline ? 'Voir la liste' : 'Voir le pipeline'}
        </button>
      </div>

      {pipeline ? (
        <Pipeline {...props} leads={matching.filter(l => l.box === 'leads')} onOpen={lead => { setPipeline(false); setSegment(SEGMENTS.find(s => s.has(lead))!.id); select(lead.id); }}
          onMove={(lead, status) => (status === 'perdu' ? setLosing(lead) : void move(lead, status))} />
      ) : (
        <>
          <div className="flex gap-1 overflow-x-auto" role="group" aria-label="Afficher">
            {[...SEGMENTS.map(s => ({ ...s, count: data.leads.filter(l => s.has(l) && (!site || l.site === site || l.other_sites.includes(site))).length })), { id: IGNORED, label: 'Ignorés', count: data.ignored.length }].map(s => (
              <button key={s.id} aria-pressed={segment === s.id && !words.length} onClick={() => { setSegment(s.id); setQuery(''); }}
                className={`min-h-10 shrink-0 rounded-lg px-3 text-sm ${segment === s.id && !words.length ? 'bg-primary/10 font-semibold text-primary' : 'font-medium text-muted-foreground hover:bg-secondary'}`}>
                {s.label} <span className="tabular-nums">{s.count}</span>
              </button>
            ))}
          </div>
          {segment === IGNORED && !words.length ? (
            <section className={`${panel} overflow-hidden`} aria-label="Emails ignorés">
              <p className="border-b border-border px-4 py-3 text-sm text-muted-foreground">Ces emails restent dans leur boîte mail. Stocky garde seulement cette ligne, pendant 30 jours, pour contrôler le tri.</p>
              {data.ignored.length === 0 ? <EmptyState title="Aucun email ignoré" /> : (
                <ul className="divide-y divide-border">
                  {data.ignored.map(mail => (
                    <li key={mail.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm sm:flex-nowrap">
                      <div className="min-w-0 flex-1 basis-full sm:basis-0">
                        <p className="truncate font-medium">{mail.sender}</p>
                        <p className="truncate text-muted-foreground">{mail.subject || 'Sans objet'}</p>
                      </div>
                      <p className="mr-auto min-w-0 text-xs text-muted-foreground sm:mr-0 sm:w-56 xl:w-96">{CATEGORY_LABELS[mail.category] || 'Autre'}, {mail.mailbox?.site}<br />{mail.reason}</p>
                      <button className={btnSecondary} disabled={!!rescuing} onClick={() => void rescue(mail.id)}>C’est un client</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] 2xl:grid-cols-[440px_minmax(0,1fr)]">
              <section className={`${panel} overflow-hidden lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto`} aria-label="Leads">
                {shown.length === 0 ? <EmptyState icon={Inbox} title={words.length ? 'Aucun lead trouvé' : 'Aucun lead ici'} /> : (
                  <ul className="divide-y divide-border">
                    {shown.map(lead => (
                      <li key={lead.id}>
                        <button onClick={() => select(lead.id)} aria-current={lead.id === selected || undefined}
                          className={`block w-full space-y-1.5 px-4 py-3 text-left ${lead.id === selected ? 'bg-primary/10' : 'hover:bg-secondary/60'}`}>
                          <span className="flex items-baseline justify-between gap-2"><strong className="truncate text-sm">{leadTitle(lead)}</strong><Waiting lead={lead} data={data} /></span>
                          <span className="line-clamp-2 text-sm text-muted-foreground">{lead.need || lead.subject}</span>
                          <LeadTags lead={lead} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {wide && (detail || <div className={panel}><EmptyState icon={Inbox} title="Choisissez un lead" /></div>)}
            </div>
          )}
        </>
      )}
      {losing && <LostReasonDialog name={leadTitle(losing)} onClose={() => setLosing(null)} onChoose={reason => { void move(losing, 'perdu', reason); setLosing(null); }} />}
    </div>
  );
}

function Pipeline({ data, leads, onOpen, onMove }: LeadsViewProps & { leads: Lead[]; onOpen: (lead: Lead) => void; onMove: (lead: Lead, status: LeadStatus) => void }) {
  const [over, setOver] = useState('');
  const value = (l: Lead) => leadValue(l, data.products, data.quote_totals);
  return (
    <div className="grid auto-cols-[minmax(230px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
      {(Object.keys(STATUS_LABELS) as LeadStatus[]).map(status => {
        const column = leads.filter(l => l.status === status);
        return (
          <section key={status} aria-label={STATUS_LABELS[status]}
            onDragOver={e => { e.preventDefault(); setOver(status); }} onDragLeave={() => setOver('')}
            onDrop={e => {
              e.preventDefault(); setOver('');
              const lead = leads.find(l => l.id === e.dataTransfer.getData('text/plain'));
              if (lead && lead.status !== status) onMove(lead, status);
            }}
            className={`min-h-40 space-y-2 rounded-xl bg-secondary p-2.5 ${over === status ? 'outline-dashed outline-2 outline-primary' : ''}`}>
            <header className="flex items-baseline justify-between gap-2 px-1"><h2 className="text-sm font-semibold">{STATUS_LABELS[status]} <span className="font-normal text-muted-foreground">{column.length}</span></h2><span className="text-xs tabular-nums text-muted-foreground">{formatMoney(column.reduce((s, l) => s + value(l), 0))}</span></header>
            {column.map(lead => (
              <button key={lead.id} draggable onDragStart={e => e.dataTransfer.setData('text/plain', lead.id)} onClick={() => onOpen(lead)}
                className="block w-full space-y-1 rounded-lg border border-border bg-card px-3 py-2.5 text-left text-sm shadow-sm hover:border-primary/50">
                <strong className="block truncate">{leadTitle(lead)}</strong>
                <span className="block truncate text-xs text-muted-foreground">{[lead.city || lead.site, agentName(data.agents.find(a => a.id === lead.assigned_user_id))].filter(Boolean).join(', ')}</span>
                <span className="flex justify-between gap-2 text-xs"><span className="tabular-nums">{value(lead) ? formatMoney(value(lead)) : 'Sans montant'}</span><span className="text-muted-foreground">{hasReplied(lead) ? 'A répondu' : since(lead.received_at)}</span></span>
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
