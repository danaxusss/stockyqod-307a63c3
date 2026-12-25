import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp, Edit3, ExternalLink, Minus, Package, Plus, Search, Trash2 } from 'lucide-react';
import { ProductImg } from '../../components/ProductImg';
import { btnPrimary, btnSecondary, btnSoft, field, fieldAuto, fieldLabel, iconBtnDanger, panel } from '../../components/backoffice/BackOfficeUi';
import { useAppContext } from '../../context/AppContext';
import { useProductOverrides } from '../../hooks/useProductOverrides';
import type { Product } from '../../types';
import { searchCatalogue } from '../../utils/catalogueSearch';
import { formatMoney } from '../../utils/format';
import { amounts, lineView } from '../../utils/leadLogic';
import { LeadsService, type LeadDetail, type LeadItem, type LeadProduct, type LeadProducts, type LeadsData } from '../../utils/leadsService';
import type { RunLead } from './LeadPanel';
import { Tag } from './leadsUi';

const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

type Line = LeadItem & { key: number };

const GRID = 'cq-table:grid-cols-[3.5rem_minmax(0,1fr)_8rem_9.5rem_6rem_9rem_2.5rem] cq-table:gap-x-4';
const DISCOUNTS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const bareNumber = '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none';
const toNumber = (value: string) => Math.max(0, parseFloat(value) || 0);
/** As saved: without the local key, nor what was never set. */
const plain = (items: LeadItem[]): LeadItem[] => items.map(({ barcode, label, quantity, name, brand, code, price, buyprice, discount, added }) =>
  JSON.parse(JSON.stringify({ barcode, label, quantity, name, brand, code, price, buyprice, discount, added })));

/** The products asked for, matched with the catalogue, up to the draft quote. */
export function LeadQuote({ detail, data, busy, run }: { detail: LeadDetail; data: LeadsData; busy: boolean; run: RunLead }) {
  const { lead } = detail;
  const [lines, setLines] = useState<Line[]>(() => lead.items.map((item, key) => ({ ...item, key })));
  const [discount, setDiscount] = useState(Number(lead.discount) || 0);
  const [found, setFound] = useState<LeadProducts>({});
  const [searching, setSearching] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [companyId, setCompanyId] = useState(lead.company_id || (data.companies.length === 1 ? data.companies[0].id : ''));

  if (lead.quote_id) {
    return (
      <section className="space-y-2">
        <h3 className="font-semibold">Devis</h3>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
          <span className="text-sm"><strong>{lead.quote_number}</strong>{data.quote_totals[lead.quote_id] !== undefined && <span className="tabular-nums">, {formatMoney(data.quote_totals[lead.quote_id])}</span>}</span>
          <Link className={btnPrimary} to={`/quote-cart/${lead.quote_id}`}><ExternalLink className="h-4 w-4" aria-hidden="true" />Ouvrir le devis</Link>
        </div>
      </section>
    );
  }

  const products = { ...detail.products, ...found };
  const sum = amounts(lines, discount, products);
  const items = plain(lines);
  const units = lines.reduce((total, l) => total + l.quantity, 0);
  const validLines = lines.every(l => Number.isInteger(l.quantity) && l.quantity >= 1 && l.quantity <= 999 && (l.discount ?? 0) <= 100);
  const unpriced = lines.some(l => lineView(l, discount, products).price <= 0);
  const changed = JSON.stringify(items) !== JSON.stringify(plain(lead.items)) || discount !== Number(lead.discount);
  const change = (key: number, values: Partial<LeadItem>) => setLines(current => current.map(l => (l.key === key ? { ...l, ...values } : l)));
  const add = (item: LeadItem) => setLines(current => [...current, { ...item, key: Math.max(-1, ...current.map(l => l.key)) + 1 }]);
  const remember = (product: LeadProduct) => setFound(current => ({ ...current, [product.barcode]: product }));
  const replace = (key: number, product: LeadProduct) => {
    remember(product);
    // Another product: what was typed for the previous one no longer applies.
    change(key, { barcode: product.barcode, name: undefined, brand: undefined, code: undefined, price: undefined, buyprice: undefined });
    setSearching(null);
  };
  const save = () => run(() => LeadsService.update(lead.id, { items, discount }), 'Enregistré');
  const convert = () => run(async () => {
    if (changed) await LeadsService.update(lead.id, { items, discount });
    return LeadsService.convert(lead.id, companyId);
  }, 'Devis créé en brouillon');

  const blocked = lead.box !== 'leads' ? 'Confirmez d’abord que c’est un client.'
    : !lines.length ? 'Ajoutez au moins un produit.'
      : sum.unknown ? 'Choisissez un produit du catalogue ou donnez un prix pour chaque ligne.'
        : unpriced ? 'Donnez un prix à chaque ligne.'
          : !validLines ? 'Vérifiez les quantités (1 à 999) et les remises (0 à 100 %).'
            : !companyId ? 'Choisissez la société du devis.' : '';

  return (
    <section className={`${panel} [container-type:inline-size]`} aria-labelledby="lead-quote-title">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 sm:px-5">
        <h3 id="lead-quote-title" className="font-semibold">Devis à préparer</h3>
        <span className="text-sm text-muted-foreground">{lines.length} ligne{lines.length !== 1 ? 's' : ''} · {units} unité{units !== 1 ? 's' : ''}</span>
        <span className="flex-1" />
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">Remise
          <select value={discount} onChange={e => { setDiscount(Number(e.target.value)); setLines(current => current.map(l => ({ ...l, discount: undefined }))); }}
            className="rounded-md border border-input bg-background px-2 py-1 text-sm font-semibold text-foreground">
            {[...new Set([...DISCOUNTS, discount])].sort((a, b) => a - b).map(d => <option key={d} value={d}>{d} %</option>)}
          </select>
        </label>
      </div>

      {lines.length > 0 && (
        <>
          <div className={`hidden border-b border-border bg-secondary/40 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground cq-table:grid ${GRID}`}>
            <span /><span>Produit</span><span className="text-center">Quantité</span><span className="text-right">Prix TTC</span><span className="text-center">Remise</span><span className="text-right">Total TTC</span><span />
          </div>
          <ul className="divide-y divide-border">
            {lines.map(line => {
              const view = lineView(line, discount, products);
              const { product, name } = view;
              return (
                <li key={line.key} className={`grid grid-cols-[3rem_minmax(0,1fr)_2.5rem] gap-x-3 gap-y-3 px-4 py-3 sm:px-5 cq-table:items-center ${GRID}`}>
                  <span className="flex h-[3.75rem] w-12 items-center justify-center overflow-hidden rounded-md border border-border bg-white">
                    <ProductImg image={product?.image} alt="" className="h-full w-full object-contain" fallback={<Package className="h-5 w-5 text-muted-foreground" aria-hidden="true" />} />
                  </span>
                  <div className="min-w-0">
                    {editing === line.key ? (
                      <div className="space-y-2">
                        <input autoFocus className={field} maxLength={200} aria-label="Nom du produit sur le devis" placeholder={product?.name || line.label} value={line.name ?? name} onChange={e => change(line.key, { name: e.target.value })} />
                        <div className="grid grid-cols-2 gap-2">
                          <input className={field} maxLength={200} placeholder="Marque" aria-label="Marque sur le devis" value={view.brand} onChange={e => change(line.key, { brand: e.target.value })} />
                          <input className={field} maxLength={200} placeholder="Code" aria-label="Code sur le devis" value={view.code} onChange={e => change(line.key, { code: e.target.value })} />
                        </div>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">Prix d’achat TTC
                          <input type="number" min={0} step="0.01" className={`${fieldAuto} !w-32 text-right tabular-nums`} placeholder="Optionnel" value={view.buyprice || ''} onChange={e => change(line.key, { buyprice: e.target.value === '' ? undefined : toNumber(e.target.value) })} />
                        </label>
                        <button type="button" onClick={() => setEditing(null)} className="flex min-h-8 items-center gap-1.5 text-sm font-semibold text-primary"><Check className="h-4 w-4" aria-hidden="true" />Terminé</button>
                      </div>
                    ) : (
                      <>
                        <button type="button" onClick={() => setEditing(line.key)} className="group flex max-w-full items-start gap-1.5 text-left" title="Modifier le libellé sur le devis">
                          <span className="font-semibold leading-snug">{name}</span>
                          <Edit3 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100 touch:opacity-100" aria-hidden="true" />
                        </button>
                        {(view.brand || view.code) && <p className="truncate text-sm text-muted-foreground">{[view.brand, view.code].filter(Boolean).join(' · ')}</p>}
                        {!line.added && fold(name) !== fold(line.label) && <p className="text-xs text-muted-foreground">Demandé : {line.label}</p>}
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          {product ? (product.stock > 0 ? <Tag tone="green">{product.stock} en stock</Tag> : <Tag tone="amber">Pas en stock</Tag>)
                            : view.known ? <Tag tone="blue">Hors catalogue</Tag> : <Tag tone="amber">Produit à choisir</Tag>}
                          <button type="button" className={btnSoft} onClick={() => setSearching(searching === line.key ? null : line.key)}>{product ? 'Changer' : 'Chercher'}</button>
                          {view.buyprice > 0 && <span>achat {formatMoney(view.buyprice)}</span>}
                        </p>
                      </>
                    )}
                  </div>
                  <button type="button" className={`${iconBtnDanger} touch:h-11 touch:w-11 cq-table:order-last`} aria-label={`Retirer ${name}`} onClick={() => setLines(current => current.filter(l => l.key !== line.key))}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
                  <div className="col-span-3 flex flex-wrap items-center gap-x-4 gap-y-2 cq-table:contents">
                    <div className="flex items-center rounded-lg border border-input cq-table:justify-self-center">
                      <button type="button" onClick={() => change(line.key, { quantity: line.quantity - 1 })} disabled={line.quantity <= 1} aria-label={`Diminuer la quantité, ${name}`} className="flex h-9 w-9 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40 touch:h-11 touch:w-11"><Minus className="h-3.5 w-3.5" aria-hidden="true" /></button>
                      <input type="number" min={1} max={999} aria-label={`Quantité, ${name}`} value={line.quantity || ''} onFocus={e => e.target.select()} onChange={e => change(line.key, { quantity: Math.floor(toNumber(e.target.value)) })}
                        className={`h-9 w-10 border-0 bg-transparent p-0 text-center text-sm font-semibold tabular-nums touch:h-11 touch:w-12 ${bareNumber}`} />
                      <button type="button" onClick={() => change(line.key, { quantity: line.quantity + 1 })} aria-label={`Augmenter la quantité, ${name}`} className="flex h-9 w-9 items-center justify-center text-muted-foreground hover:text-foreground touch:h-11 touch:w-11"><Plus className="h-3.5 w-3.5" aria-hidden="true" /></button>
                    </div>
                    <label className="flex items-center justify-end gap-1">
                      <input type="number" min={0} step="0.01" placeholder="Prix" aria-label={`Prix unitaire TTC, ${name}`} value={view.price || ''} onFocus={e => e.target.select()}
                        // Off the catalogue, giving a price is enough: the name is what the client asked for.
                        onChange={e => change(line.key, { price: toNumber(e.target.value), ...(!product && !line.name ? { name: line.label } : {}) })}
                        onBlur={() => { if (product && !line.price) change(line.key, { price: undefined }); }}
                        className={`w-28 rounded-md border bg-transparent px-1.5 py-1 text-right text-sm font-medium tabular-nums hover:border-input focus:border-input focus:ring-2 focus:ring-ring touch:border-input touch:py-2 ${view.price ? 'border-transparent underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 focus:no-underline' : 'border-amber-500/60'} ${bareNumber}`} />
                      <span className="text-sm text-muted-foreground">Dh</span>
                    </label>
                    <label className="flex items-center gap-1.5 text-sm text-muted-foreground cq-table:justify-center">
                      <span className="text-xs cq-table:sr-only">Remise</span>
                      <span className={`flex items-center rounded-md border px-1.5 ${view.rate > 0 ? 'border-amber-500/50 bg-amber-500/10' : 'border-input'}`}>
                        <input type="number" min={0} max={100} aria-label={`Remise (%), ${name}`} value={view.rate} onFocus={e => e.target.select()} onChange={e => change(line.key, { discount: Math.min(100, toNumber(e.target.value)) })}
                          className={`h-8 w-9 border-0 bg-transparent p-0 text-right text-sm tabular-nums focus:ring-0 touch:h-10 ${view.rate > 0 ? 'font-semibold text-amber-700 dark:text-amber-300' : 'text-foreground'} ${bareNumber}`} />
                        <span className="ps-0.5 text-xs">%</span>
                      </span>
                    </label>
                    <p className="ms-auto text-right font-semibold tabular-nums cq-table:ms-0">{view.price ? formatMoney(view.total) : ''}</p>
                  </div>
                  {searching === line.key && <div className="col-span-full cq-table:order-last"><ProductSearch autoFocus initial={line.label} onChoose={product => replace(line.key, product)} /></div>}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className={`p-4 sm:px-5 ${lines.length ? 'border-t border-border' : ''}`}>
        <AddProduct onChoose={product => { remember(product); add({ barcode: product.barcode, label: product.name, quantity: 1, added: true }); }} onCustom={add} />
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border px-4 py-4 sm:px-5">
        <div><p className="text-xs text-muted-foreground">Total TTC</p><p className="text-2xl font-bold tabular-nums tracking-tight">{formatMoney(sum.total)}</p></div>
        <div><p className="text-xs text-muted-foreground">Votre marge</p><p className={`text-lg font-bold tabular-nums ${sum.margin === null ? 'text-muted-foreground' : sum.margin < 0 ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300'}`}>{sum.margin === null ? 'Inconnue' : `${sum.margin} %`}</p></div>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {data.companies.length > 1 && (
            <select className={fieldAuto} aria-label="Société du devis" value={companyId} onChange={e => setCompanyId(e.target.value)}>
              <option value="">Société du devis</option>
              {data.companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          {changed && <button className={btnSecondary} disabled={busy || !validLines} onClick={() => void save()}>Enregistrer</button>}
          <button className={btnPrimary} disabled={busy || !!blocked} onClick={() => void convert()}>Créer le devis</button>
        </div>
        {blocked && lines.length > 0 && <p className="basis-full text-sm text-muted-foreground sm:text-right">{blocked}</p>}
      </div>
    </section>
  );
}

/** The same two ways in as the quote editor: the catalogue, or a product typed by hand. */
function AddProduct({ onChoose, onCustom }: { onChoose: (product: LeadProduct) => void; onCustom: (item: LeadItem) => void }) {
  const [custom, setCustom] = useState(false);
  return (
    <>
      <ProductSearch initial="" onChoose={onChoose}>
        <button type="button" onClick={() => setCustom(!custom)} aria-expanded={custom} className="flex min-h-10 shrink-0 items-center gap-1 text-sm font-semibold text-primary hover:underline">
          Produit hors catalogue {custom ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      </ProductSearch>
      {custom && <CustomProduct onAdd={item => { onCustom(item); setCustom(false); }} />}
    </>
  );
}

function CustomProduct({ onAdd }: { onAdd: (item: LeadItem) => void }) {
  const [values, setValues] = useState({ name: '', brand: '', code: '', price: '', buyprice: '', quantity: '1' });
  const name = values.name.trim(), price = toNumber(values.price), quantity = Math.floor(toNumber(values.quantity));
  return (
    <form className="mt-3 space-y-3 rounded-lg border border-border bg-secondary/40 p-3" onSubmit={e => {
      e.preventDefault();
      onAdd({ barcode: null, label: name, quantity, name, brand: values.brand.trim(), code: values.code.trim(), price, ...(toNumber(values.buyprice) ? { buyprice: toNumber(values.buyprice) } : {}), added: true });
    }}>
      <p className="text-sm font-semibold">Produit hors catalogue</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {([['name', 'Désignation *', 'text'], ['brand', 'Marque', 'text'], ['code', 'Code', 'text'], ['price', 'Prix unitaire TTC *', 'number'], ['buyprice', 'Prix d’achat TTC', 'number'], ['quantity', 'Quantité', 'number']] as const).map(([key, label, type]) => (
          <label key={key}><span className={fieldLabel}>{label}</span>
            <input autoFocus={key === 'name'} className={field} type={type} {...(type === 'number' ? { min: key === 'quantity' ? 1 : 0, step: key === 'quantity' ? 1 : 0.01 } : { maxLength: 200 })} placeholder={['brand', 'code', 'buyprice'].includes(key) ? 'Optionnel' : undefined} value={values[key]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} />
          </label>
        ))}
      </div>
      <button className={btnPrimary} disabled={!name || price <= 0 || quantity < 1 || quantity > 999}><Plus className="h-4 w-4" aria-hidden="true" />Ajouter au devis</button>
    </form>
  );
}

/** A product of the app's catalogue, with what the quote needs. */
const forLead = (p: Product): LeadProduct => ({
  barcode: p.barcode, name: p.name, brand: p.brand || '', image: p.image || null, price: Number(p.price) || 0, buyprice: Number(p.buyprice) || 0,
  stock: Object.values(p.stock_levels || {}).reduce((sum, level) => sum + (Number(level) || 0), 0),
});

function ProductSearch({ initial, autoFocus, onChoose, children }: { initial: string; autoFocus?: boolean; onChoose: (product: LeadProduct) => void; children?: ReactNode }) {
  const [query, setQuery] = useState(initial);
  const [result, setResult] = useState<ReturnType<typeof searchCatalogue>>({ products: [], close: false });
  const [searched, setSearched] = useState('');
  const { state } = useAppContext();
  const { overrides } = useProductOverrides();
  useEffect(() => {
    const search = query.trim();
    if (search.length < 2) { setResult({ products: [], close: false }); setSearched(''); return; }
    const timer = setTimeout(() => { setResult(searchCatalogue(state.products, search, overrides)); setSearched(search); }, 200);
    return () => clearTimeout(timer);
  }, [query, state.products, overrides]);
  const products = result.products.map(forLead);
  const message = !searched ? '' : result.close ? 'Rien d’exact. Les produits les plus proches :'
    : products.length ? '' : state.products.length ? 'Aucun produit. Essayez d’autres mots, ou ajoutez-le hors catalogue.' : 'Le catalogue se charge…';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 rounded-lg border border-dashed border-primary/40 bg-primary/5 px-3 focus-within:border-solid focus-within:border-primary">
        <Search className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <input autoFocus={autoFocus} type="search" aria-label={autoFocus ? 'Chercher dans le catalogue' : 'Ajouter un produit'} placeholder="Ajouter un produit : nom, marque ou référence" value={query} onChange={e => setQuery(e.target.value)}
          className="h-11 min-w-0 flex-1 basis-48 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground focus:ring-0" />
        {children}
      </div>
      {message && <p className="text-sm text-muted-foreground" role="status">{message}</p>}
      {products.length > 0 && (
        <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
          {products.map(p => (
            <li key={p.barcode}><button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-secondary" onClick={() => { onChoose(p); setQuery(''); }}>
              <span className="flex h-11 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-white"><ProductImg image={p.image} alt="" className="h-full w-full object-contain" fallback={<Package className="h-4 w-4 text-muted-foreground" aria-hidden="true" />} /></span>
              <span className="min-w-0 flex-1"><span className="block font-semibold">{p.name}</span><span className="block truncate text-xs text-muted-foreground">{[p.brand, p.barcode].filter(Boolean).join(' · ')}</span></span>
              <span className="shrink-0 text-right"><span className="block font-semibold tabular-nums">{formatMoney(p.price)}</span><span className={`block text-xs ${p.stock > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground'}`}>{p.stock > 0 ? `${p.stock} en stock` : 'Sur commande'}</span></span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
