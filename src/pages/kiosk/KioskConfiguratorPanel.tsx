import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Clipboard, KeyRound, Loader2, Plus, Save, Search, Trash2 } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import {
  KioskRequestError, KioskService, type ConfiguratorCatalogue, type ConfiguratorNeed, type ConfiguratorOption,
  type KioskAdminProduct, type KioskAdminProfile, type KioskCompanyOption,
} from '../../utils/kioskService';
import { CONFIGURATOR_SECTORS, catalogueProblem, newOption } from '../../utils/configurator';

const LEVELS: Array<{ value: string; label: string }> = [
  { value: 'E', label: 'Essentiel' }, { value: 'O', label: 'Option' }, { value: '-', label: 'Non' },
];

const message = (error: unknown) => (error instanceof Error ? error.message : 'Erreur inconnue');

/** Function or database not updated yet: the rest of the page keeps working. */
const notInstalled = (error: unknown) => error instanceof KioskRequestError
  && (error.status === 501 || /Invalid action|not installed/i.test(error.serverMessage || ''));

/** The products offered by the websites' kitchen configurator. */
export function KioskConfiguratorPanel({ profiles, companies, onDirtyChange }: {
  profiles: KioskAdminProfile[]; companies: KioskCompanyOption[]; onDirtyChange: (dirty: boolean) => void;
}) {
  const { showToast } = useToast();
  const [catalogue, setCatalogue] = useState<ConfiguratorCatalogue | null>(null);
  const [needs, setNeeds] = useState<ConfiguratorNeed[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [filter, setFilter] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const accept = useCallback((data: ConfiguratorCatalogue) => {
    setCatalogue(data);
    setNeeds(data.needs);
    setDirty(false);
    setError('');
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      accept(await KioskService.configurator());
      setMissing(false);
    } catch (err) {
      if (notInstalled(err)) setMissing(true);
      else setError(message(err));
    } finally {
      setLoading(false);
    }
  }, [accept]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const change = (id: string, update: (need: ConfiguratorNeed) => ConfiguratorNeed) => {
    setNeeds(current => current.map(need => need.id === id ? update(need) : need));
    setDirty(true);
  };

  const save = async () => {
    if (!catalogue) return;
    const problem = catalogueProblem(needs);
    if (problem) { showToast({ type: 'error', title: 'À corriger', message: problem }); return; }
    setSaving(true);
    try {
      accept(await KioskService.saveConfigurator(needs, catalogue.version));
      showToast({ type: 'success', title: 'Sélection enregistrée', message: 'Les sites reliés la reprennent en quelques minutes.' });
    } catch (err) {
      const conflict = err instanceof KioskRequestError && err.status === 409;
      showToast({
        type: 'error', title: conflict ? 'Liste modifiée entre-temps' : 'Enregistrement impossible',
        message: conflict ? 'Quelqu’un l’a enregistrée ici ou sur le site. Rechargez la liste, puis refaites vos changements.' : message(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const query = filter.trim().toLowerCase();
  const shown = useMemo(() => needs.filter(need => !query
    || [need.n, ...need.opts.flatMap(option => [option.n, option.ref, option.sn || ''])].some(value => value.toLowerCase().includes(query))), [needs, query]);
  const options = needs.flatMap(need => need.opts);
  const absent = options.filter(option => option.stk === 'missing').length;

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>;
  if (missing) {
    return <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900"><strong className="block">Configurateur pas encore activé</strong><span className="mt-1 block">Exécutez la migration « kitchen_configurator » dans Supabase, puis redéployez la fonction « kiosk ».</span></div>;
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
        <div>
          <h2 className="text-lg font-semibold">Produits du configurateur</h2>
          <p className="text-sm text-muted-foreground">
            {needs.length
              ? <>{options.length} produits pour {needs.length} besoins{catalogue?.updated_at ? `, modifiés le ${new Date(catalogue.updated_at).toLocaleString('fr-MA', { dateStyle: 'medium', timeStyle: 'short' })}${catalogue.updated_by ? ` par ${catalogue.updated_by}` : ''}` : ''}.</>
              : 'Aucune liste pour le moment.'}
            {absent > 0 && <span className="font-medium text-red-600"> {absent} absent(s) de Stocky, masqué(s) sur les sites.</span>}
          </p>
        </div>
        {needs.length > 0 && (
          <div className="flex gap-2">
            {dirty && <button onClick={() => catalogue && accept(catalogue)} className="h-10 rounded-lg border px-4 text-sm font-medium hover:bg-accent">Annuler</button>}
            <button onClick={save} disabled={!dirty || saving} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Enregistrer
            </button>
          </div>
        )}
      </div>
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error} <button onClick={load} className="font-semibold underline">Réessayer</button></div>}

      <SyncKeys profiles={profiles} empty={!needs.length} />

      {needs.length > 0 && (
        <>
          <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filtrer par besoin, nom ou référence…" aria-label="Filtrer" className="field pl-10" /></div>
          <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
            {shown.map(need => {
              const open = openId === need.id;
              const lost = need.opts.some(option => option.stk === 'missing');
              return (
                <div key={need.id}>
                  <button onClick={() => setOpenId(open ? null : need.id)} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40">
                    {open ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                    <span className="min-w-0 flex-1 font-medium">{need.n}</span>
                    {lost && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">À corriger</span>}
                    <span className="shrink-0 text-sm text-muted-foreground">{need.opts.length} produit(s)</span>
                  </button>
                  {open && <NeedEditor need={need} companyId={companies[0]?.id || ''} onChange={update => change(need.id, update)} />}
                </div>
              );
            })}
            {!shown.length && <p className="p-8 text-center text-sm text-muted-foreground">Aucun résultat.</p>}
          </div>
        </>
      )}
    </section>
  );
}

function NeedEditor({ need, companyId, onChange }: {
  need: ConfiguratorNeed; companyId: string; onChange: (update: (need: ConfiguratorNeed) => ConfiguratorNeed) => void;
}) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<KioskAdminProduct[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const term = search.trim();
    if (term.length < 2 || !companyId) { setResults([]); setSearching(false); return; }
    let current = true;
    setSearching(true);
    const timer = setTimeout(() => {
      KioskService.searchProducts(companyId, term)
        .then(found => { if (current) setResults(found); })
        .catch(() => { if (current) setResults([]); })
        .finally(() => { if (current) setSearching(false); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [search, companyId]);

  const patch = (index: number, values: Partial<ConfiguratorOption>) =>
    onChange(current => ({ ...current, opts: current.opts.map((option, i) => i === index ? { ...option, ...values } : option) }));

  return (
    <div className="space-y-4 border-t bg-muted/20 p-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {CONFIGURATOR_SECTORS.map((sector, index) => (
          <label key={sector} className="block text-xs font-medium text-muted-foreground">{sector}
            <select value={need.sec[index]} onChange={e => { const value = e.target.value; onChange(current => ({ ...current, sec: current.sec.slice(0, index) + value + current.sec.slice(index + 1) })); }} className="field mt-1">
              {LEVELS.map(level => <option key={level.value} value={level.value}>{level.label}</option>)}
            </select>
          </label>
        ))}
      </div>

      <div className="space-y-3">
        {need.opts.map((option, index) => (
          <div key={`${option.id}-${option.ref}-${index}`} className="grid items-end gap-3 rounded-xl border bg-card p-3 md:grid-cols-[minmax(0,1fr)_repeat(3,84px)_auto_40px]">
            <label className="block min-w-0"><span className="mb-1 block truncate text-xs text-muted-foreground" title={option.sn}><b className="text-foreground">{option.ref}</b>{option.stk === 'missing' ? <span className="font-semibold text-red-600"> · Absent de Stocky</span> : option.sn ? ` · ${option.sn}` : ''}</span>
              <input value={option.n} maxLength={90} onChange={e => patch(index, { n: e.target.value })} aria-label="Nom montré au client" className="field" />
            </label>
            <div className="grid grid-cols-3 gap-3 md:contents">
              {([['w', 'Largeur'], ['d', 'Prof.'], ['h', 'Hauteur']] as const).map(([field, label]) => (
                <label key={field} className="block text-xs text-muted-foreground">{label} (cm)
                  <input type="number" min={5} max={600} value={option[field] || ''} onChange={e => patch(index, { [field]: Math.round(Number(e.target.value)) || 0, src: 'Saisi à la main' })} className="field mt-1" />
                </label>
              ))}
            </div>
            <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={option.on} onChange={e => patch(index, { on: e.target.checked })} />Affiché</label>
            <button type="button" aria-label={`Retirer ${option.n}`} onClick={() => onChange(current => ({ ...current, opts: current.opts.filter((_, i) => i !== index) }))} className="h-10 rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        {!need.opts.length && <p className="text-sm text-muted-foreground">Aucun produit : ce besoin n’est pas proposé sur les sites.</p>}
      </div>

      <div>
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Ajouter un produit Stocky par nom, marque ou référence…" aria-label="Ajouter un produit" className="field pl-10" />{searching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin" />}</div>
        {results.length > 0 && (
          <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border bg-card">
            {results.map(product => (
              <button key={product.barcode} type="button" onClick={() => { onChange(current => ({ ...current, opts: [...current.opts, newOption(product, current)] })); setSearch(''); }} className="flex w-full items-center gap-3 border-b p-3 text-left last:border-0 hover:bg-accent">
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{product.brand} · {product.barcode}</div></div><Plus className="h-4 w-4 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Secret key that lets a website change the list. Shown once, right after it is made. */
function SyncKeys({ profiles, empty }: { profiles: KioskAdminProfile[]; empty: boolean }) {
  const { showToast } = useToast();
  const [profileId, setProfileId] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!profileId || !window.confirm('Créer une clé pour ce kiosque ? Si le site en utilise déjà une, l’ancienne cessera de fonctionner.')) return;
    setBusy(true);
    try {
      setKey(await KioskService.createConfiguratorKey(profileId));
    } catch (err) {
      showToast({ type: 'error', title: 'Clé non créée', message: message(err) });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(key);
      showToast({ type: 'success', title: 'Clé copiée', message: 'Collez-la dans WordPress : Configurateur, Réglages.' });
    } catch {
      window.prompt('Copiez la clé :', key);
    }
  };

  return (
    <details open={empty} className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer text-sm font-semibold"><KeyRound className="mr-2 inline h-4 w-4" />Relier un site</summary>
      <p className="mt-2 text-sm text-muted-foreground">Créez une clé pour le kiosque du site, puis collez-la dans WordPress (Configurateur, Réglages). La liste se modifie alors des deux côtés. {empty && 'Le premier site relié envoie sa liste ici.'}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <select value={profileId} onChange={e => { setProfileId(e.target.value); setKey(''); }} aria-label="Kiosque du site" className="field sm:max-w-sm"><option value="">Choisir le kiosque du site</option>{profiles.filter(profile => profile.id).map(profile => <option key={profile.id} value={profile.id}>{profile.name}{profile.company?.name ? ` (${profile.company.name})` : ''}</option>)}</select>
        <button onClick={create} disabled={!profileId || busy} className="h-10 shrink-0 rounded-lg border px-4 text-sm font-medium hover:bg-accent disabled:opacity-50">Créer la clé</button>
      </div>
      {key && (
        <div className="mt-3 rounded-lg bg-muted/50 p-3 text-sm">
          <p className="mb-2 font-medium">Copiez-la maintenant, elle ne sera plus affichée.</p>
          <div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all text-xs">{key}</code><button onClick={copy} aria-label="Copier la clé" className="rounded-lg border p-2 hover:bg-accent"><Clipboard className="h-4 w-4" /></button></div>
        </div>
      )}
    </details>
  );
}
