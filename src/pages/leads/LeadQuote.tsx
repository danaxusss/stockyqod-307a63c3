import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import { btnPrimary, btnSecondary, btnSoft, field, fieldAuto, fieldLabel, fieldSm, iconBtnDanger } from '../../components/backoffice/BackOfficeUi';
import { formatMoney } from '../../utils/format';
import { amounts } from '../../utils/leadLogic';
import { LeadsService, type LeadDetail, type LeadItem, type LeadProduct, type LeadProducts, type LeadsData } from '../../utils/leadsService';
import type { RunLead } from './LeadPanel';
import { Tag } from './leadsUi';

const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

type Line = LeadItem & { key: number };

/** The products asked for, matched with the catalogue, up to the draft quote. */
export function LeadQuote({ detail, data, busy, run }: { detail: LeadDetail; data: LeadsData; busy: boolean; run: RunLead }) {
  const { lead } = detail;
  const [lines, setLines] = useState<Line[]>(() => lead.items.map((item, key) => ({ ...item, key })));
  const [discount, setDiscount] = useState(String(Number(lead.discount) || 0));
  const [found, setFound] = useState<LeadProducts>({});
  const [searching, setSearching] = useState<number | 'new' | null>(null);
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
  const rate = Number(discount.replace(',', '.'));
  const validRate = discount.trim() !== '' && rate >= 0 && rate <= 50;
  const validLines = lines.every(l => Number.isInteger(l.quantity) && l.quantity >= 1 && l.quantity <= 999);
  const sum = amounts(lines, validRate ? rate : 0, products);
  const items = lines.map(({ barcode, label, quantity }) => ({ barcode, label, quantity }));
  const changed = JSON.stringify(items) !== JSON.stringify(lead.items.map(({ barcode, label, quantity }) => ({ barcode, label, quantity }))) || rate !== Number(lead.discount);
  const change = (key: number, values: Partial<LeadItem>) => setLines(current => current.map(l => (l.key === key ? { ...l, ...values } : l)));
  const choose = (product: LeadProduct) => {
    setFound(current => ({ ...current, [product.barcode]: product }));
    if (searching === 'new') setLines(current => [...current, { key: Math.max(-1, ...current.map(l => l.key)) + 1, barcode: product.barcode, label: product.name, quantity: 1 }]);
    else if (searching !== null) change(searching, { barcode: product.barcode });
    setSearching(null);
  };
  const save = () => run(() => LeadsService.update(lead.id, { items, discount: rate }), 'Enregistré');
  const convert = () => run(async () => {
    if (changed) await LeadsService.update(lead.id, { items, discount: rate });
    return LeadsService.convert(lead.id, companyId);
  }, 'Devis créé en brouillon');

  const blocked = lead.box !== 'leads' ? 'Confirmez d’abord que c’est un client.'
    : !lines.length ? 'Ajoutez au moins un produit.'
      : sum.unknown ? 'Choisissez un produit du catalogue pour chaque ligne.'
        : !validLines ? 'Vérifiez les quantités (1 à 999).'
          : !validRate ? 'La remise va de 0 à 50 %.'
            : !companyId ? 'Choisissez la société du devis.' : '';

  return (
    <section className="space-y-3">
      <h3 className="font-semibold">Devis à préparer</h3>
      {lines.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {lines.map(line => {
            const product = line.barcode ? products[line.barcode] : undefined;
            return (
              <li key={line.key} className="py-3">
                <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
                  <div className="min-w-0 flex-1 basis-full space-y-1 sm:basis-0">
                    <p className="text-sm font-medium">{product?.name || line.label}</p>
                    {product && fold(product.name) !== fold(line.label) && <p className="text-xs text-muted-foreground">Demandé : {line.label}</p>}
                    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {product ? <><span>{product.barcode}</span>{product.stock > 0 ? <Tag tone="green">{product.stock} en stock</Tag> : <Tag tone="amber">Pas en stock</Tag>}</> : <Tag tone="amber">Produit à choisir</Tag>}
                      <button className={btnSoft} onClick={() => setSearching(searching === line.key ? null : line.key)}>{product ? 'Changer' : 'Chercher'}</button>
                    </p>
                  </div>
                  <input className={`${fieldSm} !w-20 text-right tabular-nums`} type="number" min={1} max={999} aria-label={`Quantité, ${product?.name || line.label}`} value={line.quantity || ''} onChange={e => change(line.key, { quantity: Math.floor(Number(e.target.value)) })} />
                  <span className="w-28 text-right text-sm tabular-nums">{product ? formatMoney(amounts([line], validRate ? rate : 0, products).total) : ''}</span>
                  <button className={`${iconBtnDanger} ml-auto`} aria-label={`Retirer ${product?.name || line.label}`} onClick={() => setLines(current => current.filter(l => l.key !== line.key))}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
                </div>
                {searching === line.key && <ProductSearch initial={line.label} onChoose={choose} />}
              </li>
            );
          })}
        </ul>
      )}
      {searching === 'new' ? <ProductSearch initial="" onChoose={choose} /> : <button className={btnSecondary} onClick={() => setSearching('new')}><Plus className="h-4 w-4" aria-hidden="true" />Ajouter un produit</button>}
      {lines.length > 0 && (
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <label><span className={fieldLabel}>Remise %</span><input className={`${fieldAuto} !w-24 text-right tabular-nums`} inputMode="decimal" value={discount} onChange={e => setDiscount(e.target.value)} /></label>
          <div><p className="text-xs font-semibold text-muted-foreground">Total</p><p className="text-lg font-bold tabular-nums">{formatMoney(sum.total)}</p></div>
          <div><p className="text-xs font-semibold text-muted-foreground">Votre marge</p><p className={`text-lg font-bold tabular-nums ${sum.margin !== null && sum.margin < 0 ? 'text-destructive' : ''}`}>{sum.margin === null ? 'Inconnue' : `${sum.margin} %`}</p></div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {data.companies.length > 1 && (
          <select className={fieldAuto} aria-label="Société du devis" value={companyId} onChange={e => setCompanyId(e.target.value)}>
            <option value="">Société du devis</option>
            {data.companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <button className={btnPrimary} disabled={busy || !!blocked} onClick={() => void convert()}>Créer le devis</button>
        {changed && <button className={btnSecondary} disabled={busy || !validRate || !validLines} onClick={() => void save()}>Enregistrer</button>}
      </div>
      {blocked && lines.length > 0 && <p className="text-sm text-muted-foreground">{blocked}</p>}
    </section>
  );
}

function ProductSearch({ initial, onChoose }: { initial: string; onChoose: (product: LeadProduct) => void }) {
  const [query, setQuery] = useState(initial);
  const [state, setState] = useState<{ products: LeadProduct[]; message: string }>({ products: [], message: '' });
  useEffect(() => {
    const search = query.trim();
    if (search.length < 2) { setState({ products: [], message: '' }); return; }
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const products = await LeadsService.searchProducts(search);
        if (current) setState({ products, message: products.length ? '' : 'Aucun produit. Essayez moins de mots.' });
      } catch (e) { if (current) setState({ products: [], message: (e as Error).message }); }
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [query]);
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-secondary/60 p-3">
      <input autoFocus type="search" className={field} aria-label="Chercher dans le catalogue" placeholder="Nom, référence ou marque" value={query} onChange={e => setQuery(e.target.value)} />
      {state.message && <p className="text-sm text-muted-foreground" role="status">{state.message}</p>}
      {state.products.length > 0 && (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
          {state.products.map(p => (
            <li key={p.barcode}><button className="flex w-full items-baseline justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-secondary" onClick={() => onChoose(p)}>
              <span className="min-w-0"><span className="font-medium">{p.name}</span> <span className="text-xs text-muted-foreground">{[p.brand, p.barcode, p.stock > 0 ? `${p.stock} en stock` : 'pas en stock'].filter(Boolean).join(', ')}</span></span>
              <span className="shrink-0 tabular-nums">{formatMoney(p.price)}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
