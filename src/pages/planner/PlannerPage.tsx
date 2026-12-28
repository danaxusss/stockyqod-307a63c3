import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, ExternalLink, FileText, Loader2, Mail, MessageCircle, Presentation, Save, Tag, UserRound, X } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../../components/ui/sheet';
import { useToast } from '../../context/ToastContext';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { PLANNER_PATH } from '../../lib/navigation';
import { planContent, planMessage, publicPlanUrl } from '../../utils/planner';
import { money, NO_PRICES, planQuote, type PriceLine } from '../../utils/planPrices';
import {
  PlannerService, type PlannerCatalogue, type PlannerCompany, type PlannerCustomer, type PlannerPlan, type PlannerRequest, type PlannerSaved,
} from '../../utils/plannerService';
import { readSession } from '../../utils/session';
import { buildWhatsAppShareUrl } from '../../utils/whatsappShare';
import { Field, input, PlannerClient } from './PlannerClient';
import { PlannerFrame, type PlannerSetup } from './PlannerFrame';
import { PlannerPrices } from './PlannerPrices';

const NOBODY: PlannerCustomer = { name: '', phone: '', email: '', city: '', note: '', client_id: '', budget: null, opening: '', follow_up: '', private_note: '' };
const message = (err: unknown) => (err instanceof Error ? err.message : 'Erreur inconnue');
const action = 'inline-flex h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-semibold hover:bg-accent disabled:pointer-events-none disabled:opacity-50';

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
  // The drawing, and what is typed around it (client, prices, company), change apart.
  const [drawn, setDrawn] = useState(false);
  const [typed, setTyped] = useState(false);
  const [prices, setPrices] = useState(NO_PRICES);
  const [catalogue, setCatalogue] = useState<PlannerCatalogue | null>(null);
  /** The plan as drawn now; null while its questions are still open. */
  const [content, setContent] = useState<unknown>(null);
  const [pricesOpen, setPricesOpen] = useState(() => window.matchMedia('(min-width: 1280px)').matches);
  const [presenting, setPresenting] = useState<PlannerSetup | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'' | 'save' | 'company' | 'quote'>('');
  const [error, setError] = useState('');

  const wide = useMediaQuery('(min-width: 1280px)');
  const dirty = drawn || typed;
  const seller = !!catalogue?.products;
  const quote = useMemo(() => (content && catalogue ? planQuote(content, catalogue, request, prices) : null), [content, catalogue, request, prices]);
  const company = companies.find(item => item.id === companyId);
  const keepPlan = (value: PlannerPlan) => { planRef.current = value; setPlan(value); };
  const planner = () => frame.current?.contentWindow?.planner;

  const readContent = useCallback(() => {
    const page = frame.current?.contentWindow?.planner;
    setContent(page?.ready() ? page.plan() : null);
  }, []);

  /** Loads the planner page with this company's logo, details and products. */
  const show = useCallback((brandOf: PlannerCompany, list: PlannerCatalogue, state: string | null, view: unknown, number: string) => {
    setCatalogue(list);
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
              if (now && savedContent.current !== null) setDrawn(planContent(now) !== savedContent.current);
              readContent();
            }, 500);
          },
          failed: () => showToast({ type: 'error', title: 'Plan illisible', message: 'Le planificateur n’a pas pu relire ce plan.' }),
        },
      },
    }));
  }, [showToast, readContent]);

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
      // A new plan starts with its client.
      if (!opened) setOpen(true);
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
      setTyped(true);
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
      setOpen(false);
      showToast({ type: 'error', title: 'Plan vide', message: page.ready() ? 'Ajoutez au moins un équipement avant d’enregistrer.' : 'Créez d’abord le plan.' });
      return null;
    }
    const state = page.state();
    const result = await PlannerService.save({ id: planRef.current?.id, version: planRef.current?.version, companyId, name: name.trim(), customer, state, plan: page.plan(), prices });
    const { plan: saved } = result;
    keepPlan(saved);
    setRequest(result.request);
    setName(saved.name);
    setPrices(NO_PRICES);
    savedContent.current = planContent(state);
    setDrawn(false);
    setTyped(false);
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
  askRef.current = () => (planRef.current || customer.name.trim() ? void onSave() : setOpen(true));

  const locked = !!request?.quoted;
  const makeQuote = async () => {
    if (busy) return;
    if (request?.quote_id) { navigate(`/quote-cart/${request.quote_id}`); return; }
    if (customer.name.trim().length < 2 || !customer.phone.trim()) {
      setPricesOpen(false);
      setOpen(true);
      showToast({ type: 'warning', title: 'Client à compléter', message: 'Le devis a besoin du nom et du téléphone du client.' });
      return;
    }
    if (quote?.missing) {
      setPricesOpen(true);
      showToast({ type: 'warning', title: 'Prix à fixer', message: 'Fixez les prix en jaune, puis créez le devis.' });
      return;
    }
    setBusy('quote');
    try {
      if (dirty || !request) {
        const saved = await save();
        if (!saved) return;
        if (saved.notice) { showToast({ type: 'warning', title: 'Devis non créé', message: saved.notice }); return; }
      }
      const made = await PlannerService.quote(planRef.current!.id);
      navigate(`/quote-cart/${made.quote_id}`);
    } catch (err) {
      showToast({ type: 'error', title: 'Devis non créé', message: message(err) });
    } finally {
      setBusy('');
    }
  };

  const setPrice = (line: PriceLine, value: number | null) => {
    setPrices(current => {
      const part = { ...current[line.kind] };
      if (value === null) delete part[line.key]; else part[line.key] = value;
      return { ...current, [line.kind]: part };
    });
    setTyped(true);
  };
  const swap = (line: PriceLine, option: string) => {
    if (planner()?.swap(line.option, option)) readContent();
    else showToast({ type: 'warning', title: 'Pas assez de place', message: 'Ce modèle ne tient pas à cet endroit du plan.' });
  };
  /** The client's own view of the plan, over everything else: no price, note or client file on screen. */
  const present = () => {
    if (!company || !quote) return;
    setPresenting({ brand: company.brand, cat: [], plan: { ...quote.view, number: request?.request_number || '' }, ai: '', lib: '/planner/' });
  };

  const leave = () => {
    if (dirty && !window.confirm('Quitter sans enregistrer les changements ?')) return;
    navigate(PLANNER_PATH);
  };

  const edit = (values: Partial<PlannerCustomer>) => { setCustomer(current => ({ ...current, ...values })); setTyped(true); };
  /** Nothing drawn yet: the panel only asks who the plan is for. */
  const starting = !plan && !content;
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

  const pricePanel = <PlannerPrices quote={quote} budget={customer.budget} locked={locked} busy={!!busy} onBudget={budget => edit({ budget })} onPrice={setPrice} onSwap={swap} onQuote={makeQuote} />;

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
        <button type="button" onClick={leave} aria-label="Retour aux plans" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-accent"><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold sm:text-base">{name || 'Nouveau plan'}</h1>
          <p className="truncate text-xs text-muted-foreground">{[company?.name, request?.request_number, plan ? (dirty ? 'Changements non enregistrés' : 'Enregistré') : 'Pas encore enregistré'].filter(Boolean).join(' · ')}</p>
        </div>
        {seller && <HeaderButton label="Présenter" hint="Montrer le plan au client, sans les prix ni les notes" disabled={!quote} onClick={present}><Presentation className="h-4 w-4" /></HeaderButton>}
        {seller && <HeaderButton label={quote ? money(quote.total) : 'Prix'} hint="Produits et prix" pressed={pricesOpen} onClick={() => setPricesOpen(value => !value)}><Tag className="h-4 w-4" /></HeaderButton>}
        <HeaderButton label="Client et envoi" disabled={!setup} onClick={() => setOpen(true)}><UserRound className="h-4 w-4" /></HeaderButton>
        {seller && <button type="button" onClick={makeQuote} disabled={!!busy || !quote} className={`${action} hidden shrink-0 border-primary bg-primary px-4 text-primary-foreground hover:bg-primary/90 md:inline-flex`}>{busy === 'quote' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}{locked ? 'Ouvrir le devis' : 'Créer le devis'}</button>}
      </header>

      <div className="flex min-h-0 flex-1">
      <div className="relative min-w-0 flex-1">
        {error
          ? <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"><p className="max-w-md">{error}</p><button type="button" onClick={() => navigate(PLANNER_PATH)} className={action}>Voir les plans</button></div>
          : setup
            ? <PlannerFrame key={setup.version} setup={setup.value} frameRef={frame} onLoad={() => {
                const state = planner()?.state();
                // A company just changed stays to be saved.
                if (state && !(dirty && savedContent.current !== null)) savedContent.current = planContent(state);
                readContent();
              }} />
            : <div className="flex h-full items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>}
      </div>
      {seller && wide && pricesOpen && quote && <aside className="w-[360px] shrink-0 border-l">{pricePanel}</aside>}
      </div>
      {seller && !wide && (
        <Sheet open={pricesOpen} onOpenChange={setPricesOpen}>
          <SheetContent className="w-full p-0 sm:max-w-md" onOpenAutoFocus={event => event.preventDefault()}>
            <SheetHeader className="sr-only"><SheetTitle>Produits et prix</SheetTitle><SheetDescription>Visibles par l’équipe seulement.</SheetDescription></SheetHeader>
            {pricePanel}
          </SheetContent>
        </Sheet>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md" onInteractOutside={event => {
          // The list of clients is drawn outside this panel.
          if ((event.target as Element | null)?.closest?.('[data-client-dropdown]')) event.preventDefault();
        }}>
          <SheetHeader className="text-left">
            <SheetTitle>{starting ? 'Pour quel client ?' : 'Client et envoi'}</SheetTitle>
            <SheetDescription>{starting ? 'Choisissez-le ou créez sa fiche. Vous pouvez aussi le faire plus tard.' : 'Le plan porte le logo et les coordonnées de la société choisie.'}</SheetDescription>
          </SheetHeader>
          <div className="mt-5 space-y-4">
            {companies.length > 1
              ? <Field label="Société"><select value={companyId} disabled={!!busy} onChange={e => changeCompany(e.target.value)} className={input}>{companies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
              : <p className="text-sm">Société : <b>{company?.name}</b></p>}
            {company && !company.brand.logo && <Hint>Cette société n’a pas de logo dans Stocky : son nom sera affiché à la place.</Hint>}
            {company && !company.brand.tel && <Hint>Cette société n’a pas de téléphone dans Stocky : le plan n’en montrera pas.</Hint>}
            <PlannerClient customer={customer} onChange={edit} />
            {starting && <button type="button" onClick={() => setOpen(false)} className={`${action} sticky bottom-0 w-full border-primary bg-primary text-primary-foreground hover:bg-primary/90`}>{customer.name.trim() ? 'Commencer le plan' : 'Continuer sans client'}</button>}
            {!starting && <>
            <Field label="Nom du plan"><input value={name} maxLength={120} placeholder={customer.name || 'Nom du client'} onChange={e => { setName(e.target.value); setTyped(true); }} className={input} /></Field>
            <Field label="Note pour la demande (facultatif)"><textarea value={customer.note} maxLength={300} rows={2} onChange={e => edit({ note: e.target.value })} className={`${input} h-auto py-2`} /></Field>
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
            </>}
          </div>
        </SheetContent>
      </Sheet>

      {presenting && (
        <div role="dialog" aria-modal="true" aria-label="Présentation au client" className="fixed inset-0 z-[60] flex flex-col bg-white text-neutral-900">
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-neutral-200 px-3">
            <span className="truncate text-sm font-semibold">{company?.brand.n}</span>
            <button type="button" autoFocus onClick={() => setPresenting(null)} className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm text-neutral-600 hover:bg-neutral-100"><X className="h-4 w-4" />Quitter</button>
          </div>
          <div className="min-h-0 flex-1"><PlannerFrame setup={presenting} /></div>
        </div>
      )}
    </div>
  );
}

function HeaderButton({ label, hint, pressed, disabled, onClick, children }: { label: string; hint?: string; pressed?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} disabled={disabled} title={hint || label} aria-label={hint || label} aria-pressed={pressed} className={`${action} min-w-11 shrink-0 px-3`}>{children}<span className="hidden whitespace-nowrap lg:inline">{label}</span></button>;
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{children}</p>;
}

function SendLink({ enabled, href, children }: { enabled: boolean; href: string; children: ReactNode }) {
  return enabled
    ? <a href={href} target="_blank" rel="noreferrer" className={action}>{children}</a>
    : <span aria-disabled="true" className={`${action} pointer-events-none opacity-50`}>{children}</span>;
}
