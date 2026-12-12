import { useEffect, useState } from 'react';
import { LayoutGrid, List, Loader2, Search, UserRound, X } from 'lucide-react';
import type { Client } from '../../utils/supabaseClients';
import type { KioskAgentProductInfo, KioskProduct } from '../../utils/kioskService';
import { fmt, type KioskCopy } from './kioskCopy';
import { ProductImage, QuantityStepper } from './KioskParts';

// Pieces of the kiosk's sales mode: a staff member building a request with a
// client. Staff-facing, so in French like the rest of Stocky.

export type KioskView = 'grid' | 'list';

/** Stock and reseller price under a product, for staff only. */
export function AgentProductLine({ info, compact = false }: { info?: KioskAgentProductInfo; compact?: boolean }) {
  if (!info) return <p className="px-0.5 text-[11px] text-slate-300">…</p>;
  const stock = info.stock;
  return (
    <p className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 ${compact ? 'text-xs' : 'text-[11px]'}`}>
      <span className={`inline-flex items-center gap-1 font-bold ${stock > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
        <span className={`h-2 w-2 rounded-full ${stock > 0 ? 'bg-emerald-500' : 'bg-red-500'}`} />
        Stock {fmtQty(stock)}
      </span>
      <span className="font-semibold text-slate-500">Rev. {fmt(info.reseller_price)} DH</span>
    </p>
  );
}

const fmtQty = (value: number) => new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 2 }).format(value);

/** Grid / list switch of the catalogue. */
export function ViewToggle({ view, onChange }: { view: KioskView; onChange: (view: KioskView) => void }) {
  const button = (value: KioskView, label: string, Icon: typeof List) => (
    <button type="button" onClick={() => onChange(value)} aria-pressed={view === value} aria-label={label} title={label}
      className={`flex h-10 w-10 items-center justify-center rounded-lg ${view === value ? 'bg-slate-900 text-white' : 'text-slate-500'}`}>
      <Icon className="h-5 w-5" />
    </button>
  );
  return (
    <div role="group" aria-label="Affichage" className="flex shrink-0 items-center gap-0.5 rounded-xl border-2 border-slate-200 bg-white p-0.5">
      {button('grid', 'Grille', LayoutGrid)}
      {button('list', 'Liste', List)}
    </div>
  );
}

/** One compact catalogue row: photo, name, price, stock, add. For fast picking on a phone. */
export function ProductRow({ product, quantity, info, placeholderLogo, t, accent, onOpen, onChange }: {
  product: KioskProduct; quantity: number; info?: KioskAgentProductInfo; placeholderLogo?: string | null;
  t: KioskCopy; accent: string; onOpen: () => void; onChange: (delta: number) => void;
}) {
  return (
    <article className="grid grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
      <button onClick={onOpen} aria-label={product.name} className="w-14"><ProductImage image={product.image} name={product.name} placeholderLogo={placeholderLogo} ratio="square" /></button>
      <button onClick={onOpen} className="min-w-0 text-start">
        <p className="truncate text-[11px] font-bold uppercase tracking-wide text-slate-400">{product.brand} · <span className="font-mono normal-case">{product.barcode}</span></p>
        <h2 className="line-clamp-2 text-sm font-bold leading-snug">{product.name}</h2>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2">
          <span className="text-sm font-black tabular-nums">{fmt(product.price || 0)} DH</span>
          <AgentProductLine info={info} compact />
        </div>
      </button>
      <div className="w-[8.5rem]">
        {quantity > 0
          ? <QuantityStepper quantity={quantity} onMinus={() => onChange(-1)} onPlus={() => onChange(1)} accent={accent} />
          : <button onClick={() => onChange(1)} className="min-h-11 w-full rounded-xl bg-[var(--kiosk-accent)] text-base font-bold text-[color:var(--kiosk-on-accent)] active:scale-[0.98]">+ {t.add}</button>}
      </div>
    </article>
  );
}

/**
 * Search the client base (name, phone, code) and pick a client: their details
 * fill the form, and a quote made from the request gets their full card.
 */
export function ClientPicker({ selected, onSelect, onClear }: {
  selected: Pick<Client, 'id' | 'full_name' | 'phone_number' | 'client_code'> | null;
  onSelect: (client: Client) => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Client[]>([]);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults([]); setFailed(false); return; }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      // Loaded on use: the public kiosk never needs the client base.
      import('../../utils/supabaseClients')
        .then(module => module.SupabaseClientsService.searchClients(q))
        .then(rows => { if (!cancelled) { setResults(rows); setFailed(false); } })
        .catch(() => { if (!cancelled) { setResults([]); setFailed(true); } })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  if (selected) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white"><UserRound className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{selected.full_name}</p>
          <p className="truncate text-sm text-slate-600">{selected.phone_number}{selected.client_code ? ` · ${selected.client_code}` : ''}</p>
        </div>
        <button type="button" onClick={onClear} aria-label="Changer de client" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-emerald-300 bg-white"><X className="h-5 w-5" /></button>
      </div>
    );
  }

  return (
    <div>
      <span className="mb-1.5 block text-base font-bold">Client existant</span>
      <div className="relative">
        <Search className="absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Nom, téléphone ou code client"
          className="h-14 w-full rounded-2xl border-2 border-slate-200 bg-white ps-12 pe-12 text-lg outline-none focus:border-slate-900 focus:ring-4 focus:ring-slate-900/10" />
        {searching && <Loader2 className="absolute end-4 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin text-slate-400" />}
      </div>
      {failed && <p className="mt-2 text-sm font-semibold text-red-600">Recherche impossible. Saisissez le client ci-dessous.</p>}
      {results.length > 0 && (
        <ul className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-200 bg-white">
          {results.map(client => (
            <li key={client.id}>
              <button type="button" onClick={() => { onSelect(client); setQuery(''); setResults([]); }} className="flex w-full items-center gap-3 px-4 py-3 text-start active:bg-slate-100">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{client.full_name}</span>
                  <span className="block truncate text-sm text-slate-500">{client.phone_number}{client.city ? ` · ${client.city}` : ''}</span>
                </span>
                {client.client_code && <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 font-mono text-xs font-bold text-slate-600">{client.client_code}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim().length >= 2 && !searching && !failed && results.length === 0 && (
        <p className="mt-2 text-sm text-slate-500">Aucun client trouvé : saisissez un nouveau client ci-dessous.</p>
      )}
    </div>
  );
}
