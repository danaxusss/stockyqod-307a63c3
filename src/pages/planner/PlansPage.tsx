import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink, Loader2, PencilRuler, Plus, Search, Trash2 } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../context/ToastContext';
import { PLANNER_PATH } from '../../lib/navigation';
import { publicPlanUrl } from '../../utils/planner';
import { PlannerService, type PlannerPlanRow } from '../../utils/plannerService';

const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const today = () => new Date().toLocaleDateString('en-CA');
const day = (value: string) => new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

/** Kitchen plans: drawn by the team, or sent by the websites' clients. */
export default function PlansPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [plans, setPlans] = useState<PlannerPlanRow[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = () => {
    setError('');
    PlannerService.list().then(setPlans).catch(err => setError(err instanceof Error ? err.message : 'Chargement impossible'));
  };
  useEffect(load, []);

  const shown = useMemo(() => {
    const words = plain(search).split(/\s+/).filter(Boolean);
    const due = (plan: PlannerPlanRow) => !!plan.customer.follow_up && plan.customer.follow_up <= today();
    // Clients to call back today or earlier come first.
    return [...(plans || [])].sort((a, b) => Number(due(b)) - Number(due(a))).filter(plan => {
      const text = plain([plan.name, plan.summary, plan.customer.name, plan.customer.phone, plan.customer.city, plan.company?.name, plan.request?.request_number, plan.source].filter(Boolean).join(' '));
      return words.every(word => text.includes(word));
    });
  }, [plans, search]);

  const remove = async (plan: PlannerPlanRow) => {
    if (!window.confirm(`Supprimer le plan « ${plan.name} » ? Le lien déjà envoyé au client ne marchera plus.`)) return;
    try {
      await PlannerService.remove(plan.id);
      setPlans(current => current && current.filter(item => item.id !== plan.id));
    } catch (err) {
      showToast({ type: 'error', title: 'Suppression impossible', message: err instanceof Error ? err.message : 'Erreur inconnue' });
    }
  };

  return (
    <div>
      <PageHeader title="Plans de cuisine" subtitle="Dessinez le plan d’un client, envoyez-le : sa demande arrive dans « Demandes en ligne »."
        actions={<Link to={`${PLANNER_PATH}/nouveau`} className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"><Plus className="h-4 w-4" />Nouveau plan</Link>}>
        <label className="relative block max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Client, téléphone, numéro de demande…" aria-label="Rechercher un plan" className="h-11 w-full rounded-lg border border-border bg-card pl-9 pr-3 text-base sm:text-sm" />
        </label>
      </PageHeader>

      {error && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"><span>{error}</span><button type="button" onClick={load} className="h-10 rounded-lg border border-red-200 bg-white px-4 font-semibold">Réessayer</button></div>}
      {!plans && !error && <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
      {plans && !shown.length && (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <PencilRuler className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-semibold">{plans.length ? 'Aucun plan ne correspond.' : 'Aucun plan pour le moment.'}</p>
          {!plans.length && <p className="mt-1 text-sm text-muted-foreground">Les plans envoyés par vos sites arriveront aussi ici.</p>}
        </div>
      )}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {shown.map(plan => (
          <li key={plan.id} className="flex flex-col rounded-xl border bg-card p-4 shadow-sm">
            <button type="button" onClick={() => navigate(`${PLANNER_PATH}/${plan.id}`)} className="min-w-0 flex-1 text-left">
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0 break-words font-semibold hover:underline">{plan.name}</span>
                {plan.request && <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700">{plan.request.request_number}</span>}
              </span>
              <span className="mt-1 block text-sm text-muted-foreground">{plan.summary}</span>
              {plan.customer.follow_up && <span className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${plan.customer.follow_up <= today() ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>À relancer le {day(`${plan.customer.follow_up}T00:00`)}</span>}
              <span className="mt-2 block text-xs text-muted-foreground">{[plan.company?.name, plan.source ? `Site ${plan.source}` : plan.author?.custom_seller_name || plan.author?.username, day(plan.updated_at)].filter(Boolean).join(' · ')}</span>
            </button>
            <div className="mt-3 flex items-center gap-2 border-t pt-3">
              <Link to={`${PLANNER_PATH}/${plan.id}`} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold hover:bg-accent"><PencilRuler className="h-4 w-4" />Ouvrir</Link>
              <a href={publicPlanUrl(plan.public_key)} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold hover:bg-accent"><ExternalLink className="h-4 w-4" />Vue client</a>
              {!plan.request_id && <button type="button" onClick={() => remove(plan)} aria-label={`Supprimer ${plan.name}`} className="ml-auto flex h-10 w-10 items-center justify-center rounded-lg text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
