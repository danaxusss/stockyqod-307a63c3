import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PlannerError, PlannerService, type PlannerBrand } from '../../utils/plannerService';
import { PlannerFrame } from './PlannerFrame';

/** The client's page: their plan with the company's logo and details, without prices. */
export default function PublicPlanPage() {
  const { key = '' } = useParams();
  const [data, setData] = useState<{ brand: PlannerBrand; plan: unknown } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    PlannerService.publicPlan(key)
      .then(result => { if (active) { setData(result); document.title = `Votre plan · ${result.brand.n}`; } })
      .catch(err => { if (active) setError(err instanceof PlannerError && err.status === 404 ? 'Ce plan n’existe pas ou n’est plus disponible.' : 'Le plan n’a pas pu être ouvert. Vérifiez votre connexion.'); });
    return () => { active = false; };
  }, [key, attempt]);

  const setup = useMemo(() => data && { brand: data.brand, plan: data.plan, cat: [], ai: '', lib: '/planner/' }, [data]);
  if (setup) return <div className="h-dvh"><PlannerFrame setup={setup} /></div>;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
      {error
        ? <><p className="max-w-sm text-foreground">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)} className="h-11 rounded-lg border px-5 text-sm font-semibold hover:bg-accent">Réessayer</button></>
        : <><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /><p className="text-sm text-muted-foreground">Ouverture de votre plan…</p></>}
    </main>
  );
}
