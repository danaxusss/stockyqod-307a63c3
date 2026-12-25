import { useState } from 'react';
import { CheckCircle2, FileText, Loader2, ShoppingCart } from 'lucide-react';
import { formatMoney } from '../../utils/format';
import { priceOf, type Proposal } from '../../utils/assistantTools';
import type { Product } from '../../types';

interface Props {
  proposal: Proposal;
  products: Map<string, Product>;
  onCreate: () => Promise<void>;
  onCart: () => void;
  onOpen: (to: string) => void;
}

/** A quote the assistant prepared: nothing is saved until the user says so. */
export function ProposalCard({ proposal, products, onCreate, onCart, onOpen }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lines = proposal.lines.flatMap(l => {
    const product = products.get(l.barcode);
    return product ? [{ ...l, product, total: priceOf(product, l.priceType) * l.quantity }] : [];
  });
  const { customer, created } = proposal;
  const contact = [customer.phone, customer.city].filter(Boolean).join(' · ');

  const create = async () => {
    setSaving(true);
    setError(null);
    try { await onCreate(); } catch (e) { setError(e instanceof Error ? e.message : 'Le devis n’a pas été enregistré.'); } finally { setSaving(false); }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background text-sm">
      <div className="border-b border-border px-3 py-2">
        <p className="font-semibold text-foreground">{customer.name ? `Devis pour ${customer.name}` : 'Proposition de devis'}</p>
        {contact && <p className="text-xs text-muted-foreground">{contact}</p>}
      </div>
      <ul className="divide-y divide-border">
        {lines.map((l, i) => (
          <li key={i} className="flex items-baseline gap-2 px-3 py-2">
            <span className="shrink-0 font-semibold tabular-nums text-foreground">{l.quantity} ×</span>
            <span className="min-w-0 flex-1 text-foreground">{l.product.name}{l.priceType === 'reseller' && <span className="text-xs text-muted-foreground"> (prix revendeur)</span>}</span>
            <span className="shrink-0 tabular-nums text-foreground">{formatMoney(l.total)}</span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t border-border px-3 py-2 font-bold text-foreground"><span>Total TTC</span><span className="tabular-nums">{formatMoney(lines.reduce((s, l) => s + l.total, 0))}</span></p>
      {proposal.missing.length > 0 && <p className="border-t border-border px-3 py-2 text-xs text-amber-700 dark:text-amber-400">Introuvable au catalogue : {proposal.missing.join(', ')}</p>}
      {error && <p className="px-3 pt-2 text-xs text-destructive" role="alert">{error}</p>}
      <div className="flex gap-2 p-2">
        {created ? (
          <button onClick={() => onOpen(`/quote-cart/${created.id}`)} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 font-semibold text-white hover:bg-emerald-700">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />Devis créé, l’ouvrir
          </button>
        ) : (
          <>
            <button onClick={create} disabled={saving} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-3 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileText className="h-4 w-4" aria-hidden="true" />}Créer le devis
            </button>
            <button onClick={onCart} disabled={saving} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border text-foreground hover:bg-secondary" aria-label="Ajouter au panier de devis" title="Ajouter au panier de devis"><ShoppingCart className="h-4 w-4" /></button>
          </>
        )}
      </div>
    </div>
  );
}
