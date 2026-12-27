import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { Lock, RefreshCw } from 'lucide-react';
import { useAccess } from '../../hooks/useAccess';
import { PageHeader } from '../../components/PageHeader';
import { btnPrimary, btnSecondary, EmptyState, LoadingState } from '../../components/backoffice/BackOfficeUi';
import { LEADS_PATH } from '../../lib/navigation';
import { LeadsService, type Lead, type LeadsData } from '../../utils/leadsService';
import { AlertsPrompt } from './LeadAlerts';
import { LeadsToday } from './LeadsToday';
import { LeadsList } from './LeadsList';
import { LeadsResults } from './LeadsResults';
import { LeadsSettings } from './LeadsSettings';

const VIEWS = {
  '': { title: 'Aujourd’hui', subtitle: 'Les clients qui attendent une action, le plus urgent en premier.' },
  liste: { title: 'Tous les leads', subtitle: 'Les demandes de prix trouvées dans vos boîtes mail.' },
  resultats: { title: 'Résultats', subtitle: 'Ce que rapporte chaque site.' },
  reglages: { title: 'Réglages des leads', subtitle: 'Boîtes mail reliées, délais et test du tri.' },
};
const REFRESH_MS = 60_000;

export default function LeadsPage() {
  const { access } = useAccess();
  // The server refuses everyone else anyway. Not a redirect: after a reload the
  // rights are known a moment later, and the page must still be there.
  return access.superAdmin ? <Leads /> : null;
}

function Leads() {
  const { view = '' } = useParams();
  const [data, setData] = useState<LeadsData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Answers can arrive out of order: only the latest question counts.
  const asked = useRef(0);

  const reload = useCallback(async () => {
    const turn = ++asked.current;
    setBusy(true);
    try {
      const fresh = await LeadsService.load();
      if (turn === asked.current) { setData(fresh); setError(''); }
    } catch (e) {
      if (turn === asked.current) setError(e instanceof Error ? e.message : 'Leads indisponibles.');
    } finally {
      if (turn === asked.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const turns = asked;
    void reload();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, REFRESH_MS);
    return () => { clearInterval(timer); turns.current++; };
  }, [reload]);

  const onLead = useCallback((lead: Lead, removed = false) => {
    // An older list still on its way must not undo this change.
    asked.current++;
    setBusy(false);
    setData(current => current && ({
      ...current,
      leads: removed ? current.leads.filter(l => l.id !== lead.id)
        : current.leads.some(l => l.id === lead.id) ? current.leads.map(l => (l.id === lead.id ? { ...l, ...lead } : l)) : [lead, ...current.leads],
    }));
  }, []);

  if (!(view in VIEWS)) return <Navigate to={LEADS_PATH} replace />;
  const { title, subtitle } = VIEWS[view as keyof typeof VIEWS];
  const props = data && { data, reload, onLead };

  return (
    <div className="mx-auto max-w-[110rem]">
      <PageHeader title={title} subtitle={subtitle} actions={
        <>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Lock className="h-3.5 w-3.5" aria-hidden="true" />Super admin seul</span>
          <button onClick={() => void reload()} disabled={busy} className={btnSecondary}><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />Actualiser</button>
        </>
      } />
      {error && data && <p role="alert" className="mb-4 rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">Liste non actualisée. {error}</p>}
      {!props ? (error
        ? <EmptyState title="Les leads ne s’affichent pas" hint={error}><button className={btnPrimary} onClick={() => void reload()}>Réessayer</button></EmptyState>
        : <LoadingState label="Chargement des leads…" />
      ) : view === 'liste' ? <LeadsList {...props} />
        : view === 'resultats' ? <LeadsResults {...props} />
          : view === 'reglages' ? <LeadsSettings {...props} />
            : <><AlertsPrompt /><LeadsToday {...props} /></>}
    </div>
  );
}
