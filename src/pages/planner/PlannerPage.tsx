import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, ExternalLink, Loader2, Mail, MessageCircle, Save, UserRound } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../../components/ui/sheet';
import { useToast } from '../../context/ToastContext';
import { PLANNER_PATH } from '../../lib/navigation';
import { planContent, planMessage, publicPlanUrl } from '../../utils/planner';
import {
  PlannerService, type PlannerCatalogue, type PlannerCompany, type PlannerCustomer, type PlannerPlan, type PlannerRequest, type PlannerSaved,
} from '../../utils/plannerService';
import { readSession } from '../../utils/session';
import { buildWhatsAppShareUrl } from '../../utils/whatsappShare';
import { PlannerFrame, type PlannerSetup } from './PlannerFrame';

const NOBODY: PlannerCustomer = { name: '', phone: '', email: '', city: '', note: '' };
const message = (err: unknown) => (err instanceof Error ? err.message : 'Erreur inconnue');
const action = 'inline-flex h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-semibold hover:bg-accent disabled:pointer-events-none disabled:opacity-50';
const input = 'h-11 w-full rounded-lg border border-border bg-background px-3 text-base sm:text-sm';

/** The kitchen planner, full screen, with the plan's client, company and request. */
export default function PlannerPage() {
  const { id = '', requestId = '' } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const frame = useRef<HTMLIFrameElement>(null);
  const planRef = useRef<PlannerPlan | null>(null);
  const savedContent = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const askRef = useRef<() => void>(() => {});

  const [companies, setCompanies] = useState<PlannerCompany[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [setup, setSetup] = useState<{ value: PlannerSetup; version: number } | null>(null);
  const [plan, setPlan] = useState<PlannerPlan | null>(null);
  const [request, setRequest] = useState<PlannerRequest | null>(null);
  const [name, setName] = useState('');
  const [customer, setCustomer] = useState<PlannerCustomer>(NOBODY);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'' | 'save' | 'company'>('');
  const [error, setError] = useState('');

  const company = companies.find(item => item.id === companyId);
  const keepPlan = (value: PlannerPlan) => { planRef.current = value; setPlan(value); };
  const planner = () => frame.current?.contentWindow?.planner;

  /** Loads the planner page with this company's logo, details and products. */
  const show = useCallback((brandOf: PlannerCompany, list: PlannerCatalogue, state: string | null, view: unknown, number: string) => {
    setSetup(current => ({
      version: (current?.version || 0) + 1,
      value: {
        brand: brandOf.brand, cat: list.needs, plan: null, ai: list.ai, lib: '/planner/',
        team: {
          key: readSession()?.user?.id || '', plan: planRef.current?.id || null, state, view, number,
          ask: () => askRef.current(),
          change: () => {
            clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              const now = planner()?.state();
              if (now && savedContent.current !== null) setDirty(planContent(now) !== savedContent.current);
            }, 500);
          },
          failed: () => showToast({ type: 'error', title: 'Plan illisible', message: 'Le planificateur n’a pas pu relire ce plan.' }),
        },
      },
    }));
  }, [showToast]);

  useEffect(() => {
    // The first save gives the page its address: the plan is already open.
    if (id && planRef.current?.id === id) return;
    let active = true;
    (async () => {
      const [{ companies: list, own }, opened] = await Promise.all([
        PlannerService.companies(),
        id === 'nouveau' ? null : PlannerService.get(id ? { id } : { requestId }),
      ]);
      const chosen = list.find(item => item.id === opened?.plan.company_id) || list.find(item => item.id === own) || list[0];
      if (!chosen) throw new Error('Aucune société n’est reliée à votre compte.');
      const products = await PlannerService.catalogue(chosen.id);
      if (!active) return;
      if (opened) {
        keepPlan(opened.plan);
        setRequest(opened.request);
        setName(opened.plan.name);
        setCustomer({ ...NOBODY, ...opened.plan.customer });
      }
      setCompanies(list);
      setCompanyId(chosen.id);
      show(chosen, products, opened?.plan.state || null, opened?.plan.view || null, opened?.request?.request_number || '');
    })().catch(err => { if (active) setError(message(err)); });
    return () => { active = false; };
  }, [id, requestId, show]);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const changeCompany = async (next: string) => {
    const chosen = companies.find(item => item.id === next);
    const state = planner()?.state();
    if (!chosen || !state) return;
    setBusy('company');
    try {
      const products = await PlannerService.catalogue(next);
      setCompanyId(next);
      show(chosen, products, state, null, request?.request_number || '');
      setDirty(true);
    } catch (err) {
      showToast({ type: 'error', title: 'Société inaccessible', message: message(err) });
    } finally {
      setBusy('');
    }
  };

  /** Saves the plan; null when it could not be. */
  const save = async (): Promise<PlannerSaved | null> => {
    const page = planner();
    if (!page) return null;
    if (page.problems().empty) {
      showToast({ type: 'error', title: 'Plan vide', message: 'Ajoutez au moins un équipement avant d’enregistrer.' });
      return null;
    }
    const state = page.state();
    const result = await PlannerService.save({ id: planRef.current?.id, version: planRef.current?.version, companyId, name: name.trim(), customer, state, plan: page.plan() });
    const { plan: saved } = result;
    keepPlan(saved);
    setRequest(result.request);
    setName(saved.name);
    savedContent.current = planContent(state);
    setDirty(false);
    if (setup?.value.team) {
      setup.value.team.plan = saved.id;
      setup.value.team.number = result.request?.request_number || '';
      try { localStorage.removeItem(`stocky-plan-${setup.value.team.key}`); } catch { /* storage refused: nothing was kept */ }
    }
    if (id !== saved.id) navigate(`${PLANNER_PATH}/${saved.id}`, { replace: true });
    return result;
  };

  const onSave = async () => {
    if (busy) return;
    setBusy('save');
    try {
      const saved = await save();
      if (!saved) return;
      showToast(saved.notice
        ? { type: 'warning', title: 'Plan enregistré', message: `Plan enregistré. ${saved.notice}` }
        : { type: 'success', title: 'Plan enregistré', message: `Plan enregistré, demande ${saved.request?.request_number} à jour` });
    } catch (err) {
      showToast({ type: 'error', title: 'Enregistrement impossible', message: message(err) });
    } finally {
      setBusy('');
    }
  };

  // The planner's own "Enregistrer": a new plan first asks for its client.
  askRef.current = () => (planRef.current ? void onSave() : setOpen(true));

  const leave = () => {
    if (dirty && !window.confirm('Quitter sans enregistrer les changements ?')) return;
    navigate(PLANNER_PATH);
  };

  const edit = (values: Partial<PlannerCustomer>) => { setCustomer(current => ({ ...current, ...values })); setDirty(true); };
  const url = plan ? publicPlanUrl(plan.public_key) : '';
  const text = company ? planMessage(customer.name, company.brand, url) : '';
  const sendable = !!plan && !dirty;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      showToast({ type: 'success', title: 'Lien copié', message: 'Lien copié : collez-le dans votre message.' });
    } catch {
      showToast({ type: 'error', title: 'Copie impossible', message: url });
    }
  };

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
        <button type="button" onClick={leave} aria-label="Retour aux plans" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-accent"><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold sm:text-base">{name || 'Nouveau plan'}</h1>
          <p className="truncate text-xs text-muted-foreground">{[company?.name, request?.request_number, plan ? (dirty ? 'Changements non enregistrés' : 'Enregistré') : 'Pas encore enregistré'].filter(Boolean).join(' · ')}</p>
        </div>
        <button type="button" onClick={() => setOpen(true)} disabled={!setup} className={`${action} shrink-0 px-3`}><UserRound className="h-4 w-4" />Client et envoi</button>
      </header>

      <div className="relative min-h-0 flex-1">
        {error
          ? <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"><p className="max-w-md">{error}</p><button type="button" onClick={() => navigate(PLANNER_PATH)} className={action}>Voir les plans</button></div>
          : setup
            ? <PlannerFrame key={setup.version} setup={setup.value} frameRef={frame} onLoad={() => {
                const state = planner()?.state();
                // A company just changed stays to be saved.
                if (state && !(dirty && savedContent.current !== null)) savedContent.current = planContent(state);
              }} />
            : <div className="flex h-full items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>}
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader className="text-left">
            <SheetTitle>Client et envoi</SheetTitle>
            <SheetDescription>Le plan porte le logo et les coordonnées de la société choisie.</SheetDescription>
          </SheetHeader>
          <div className="mt-5 space-y-4">
            {companies.length > 1
              ? <Field label="Société"><select value={companyId} disabled={!!busy} onChange={e => changeCompany(e.target.value)} className={input}>{companies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
              : <p className="text-sm">Société : <b>{company?.name}</b></p>}
            {company && !company.brand.logo && <Hint>Cette société n’a pas de logo dans Stocky : son nom sera affiché à la place.</Hint>}
            {company && !company.brand.tel && <Hint>Cette société n’a pas de téléphone dans Stocky : le plan n’en montrera pas.</Hint>}
            <Field label="Nom du client"><input value={customer.name} maxLength={120} onChange={e => edit({ name: e.target.value })} autoComplete="off" className={input} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Téléphone"><input value={customer.phone} maxLength={40} inputMode="tel" onChange={e => edit({ phone: e.target.value })} autoComplete="off" className={input} /></Field>
              <Field label="Ville"><input value={customer.city} maxLength={60} onChange={e => edit({ city: e.target.value })} autoComplete="off" className={input} /></Field>
            </div>
            <Field label="E-mail (facultatif)"><input value={customer.email} maxLength={160} inputMode="email" onChange={e => edit({ email: e.target.value })} autoComplete="off" className={input} /></Field>
            <Field label="Nom du plan"><input value={name} maxLength={120} placeholder={customer.name || 'Nom du client'} onChange={e => { setName(e.target.value); setDirty(true); }} className={input} /></Field>
            <Field label="Note (facultatif)"><textarea value={customer.note} maxLength={300} rows={2} onChange={e => edit({ note: e.target.value })} className={`${input} h-auto py-2`} /></Field>
            <button type="button" onClick={onSave} disabled={!!busy} className={`${action} w-full border-primary bg-primary text-primary-foreground hover:bg-primary/90`}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Enregistrer</button>

            <section className="border-t pt-4">
              <h2 className="text-sm font-semibold">Envoyer le plan au client</h2>
              {!sendable && <p className="mt-1 text-sm text-muted-foreground">Enregistrez d’abord : le client verra la dernière version.</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <SendLink enabled={sendable && !!customer.phone} href={buildWhatsAppShareUrl(customer.phone, text)}><MessageCircle className="h-4 w-4" />WhatsApp</SendLink>
                <SendLink enabled={sendable && !!customer.email} href={`mailto:${encodeURIComponent(customer.email)}?subject=${encodeURIComponent(`Votre plan · ${company?.brand.n || ''}`)}&body=${encodeURIComponent(text)}`}><Mail className="h-4 w-4" />E-mail</SendLink>
                <button type="button" onClick={copy} disabled={!sendable} className={action}><Copy className="h-4 w-4" />Copier le lien</button>
                <SendLink enabled={sendable} href={url}><ExternalLink className="h-4 w-4" />Vue client</SendLink>
              </div>
            </section>

            <section className="border-t pt-4">
              <h2 className="text-sm font-semibold">{request ? `Demande ${request.request_number}` : 'Demande de devis'}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {request?.quoted ? 'Le devis est déjà fait : la demande ne change plus.'
                  : request ? 'Elle suit ce plan à chaque enregistrement. Les prix et produits modifiés dans la demande restent.'
                    : 'Créée à votre nom dans « Demandes en ligne » dès le premier enregistrement.'}
              </p>
            </section>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-sm font-medium text-muted-foreground">{label}</span>{children}</label>;
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{children}</p>;
}

function SendLink({ enabled, href, children }: { enabled: boolean; href: string; children: ReactNode }) {
  return enabled
    ? <a href={href} target="_blank" rel="noreferrer" className={action}>{children}</a>
    : <span aria-disabled="true" className={`${action} pointer-events-none opacity-50`}>{children}</span>;
}
