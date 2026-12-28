import { useEffect, useState } from 'react';
import { ArrowLeftRight, FileText, Loader2 } from 'lucide-react';
import { money, type PlanQuote, type PriceLine } from '../../utils/planPrices';

const field = 'h-11 w-full rounded-lg border border-border bg-background px-3 text-base text-foreground sm:text-sm disabled:opacity-60';

interface Props {
  quote: PlanQuote | null;
  budget: number | null;
  /** The quote is made: nothing changes any more. */
  locked: boolean;
  busy: boolean;
  onBudget: (value: number | null) => void;
  onPrice: (line: PriceLine, value: number | null) => void;
  onSwap: (line: PriceLine, option: string) => void;
  onQuote: () => void;
}

/** The plan's products with their price and stock. For the team: the planner itself never shows them. */
export function PlannerPrices({ quote, budget, locked, busy, onBudget, onPrice, onSwap, onQuote }: Props) {
  const [swapping, setSwapping] = useState('');
  const left = quote && budget ? budget - quote.total : null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <h2 className="pt-4 text-base font-semibold">Produits et prix</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">Visibles par l’équipe seulement.</p>
        {!quote && <p className="mt-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Créez le plan : ses produits, leurs prix et leur stock s’affichent ici.</p>}
        <ul className="mt-2 divide-y">
          {quote?.lines.map(line => (
            <li key={line.kind + line.key} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 break-words text-sm font-semibold">{line.quantity > 1 && <span className="text-primary">{line.quantity} × </span>}{line.name}</p>
                <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums">{line.price === null ? '' : money(line.price * line.quantity)}</span>
              </div>
              <p className="mt-0.5 break-words text-xs text-muted-foreground">{line.detail}{line.hint && ` · Habituellement ${line.hint}`}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <PriceInput line={line} disabled={locked} onChange={value => onPrice(line, value)} />
                {line.stock !== null && <Stock value={line.stock} needed={line.quantity} />}
                {!locked && line.choices.length > 0 && (
                  <button type="button" aria-expanded={swapping === line.key} onClick={() => setSwapping(swapping === line.key ? '' : line.key)} className="ml-auto inline-flex h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-accent">
                    <ArrowLeftRight className="h-4 w-4" />Changer
                  </button>
                )}
              </div>
              {swapping === line.key && !locked && (
                <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto rounded-lg border bg-muted/40 p-1">
                  {line.choices.map(choice => (
                    <li key={choice.id}>
                      <button type="button" onClick={() => { onSwap(line, choice.id); setSwapping(''); }} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-background">
                        <span className="min-w-0 break-words">{choice.name}<Stock value={choice.stock} needed={line.quantity} block /></span>
                        <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{money(choice.price)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className="shrink-0 space-y-3 border-t bg-background p-4">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Budget du client (DH)</span>
          <span className="w-36"><Amount value={budget} label="Budget du client" onChange={onBudget} /></span>
        </label>
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-semibold">Total</span>
          <span className="text-xl font-bold tabular-nums">{money(quote?.total || 0)}</span>
        </div>
        {left !== null && <p className={`text-right text-sm font-semibold ${left < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{left < 0 ? `Dépasse le budget de ${money(-left)}` : `Reste ${money(left)}`}</p>}
        {!!quote?.missing && <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{quote.missing > 1 ? `${quote.missing} prix à fixer` : '1 prix à fixer'} avant le devis.</p>}
        <button type="button" onClick={onQuote} disabled={busy || !quote} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}{locked ? 'Ouvrir le devis' : 'Créer le devis'}
        </button>
      </div>
    </div>
  );
}

function PriceInput({ line, disabled, onChange }: { line: PriceLine; disabled: boolean; onChange: (value: number | null) => void }) {
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span className="w-28"><Amount value={line.price} label={`Prix unitaire : ${line.name}`} placeholder="Prix à fixer" missing={!line.price} disabled={disabled} onChange={onChange} /></span>DH
    </span>
  );
}

/** Keeps the text as typed ("1 250,5") and gives the number it means. */
function Amount({ value, label, placeholder, missing, disabled, onChange }: {
  value: number | null; label: string; placeholder?: string; missing?: boolean; disabled?: boolean; onChange: (value: number | null) => void;
}) {
  const shown = value === null ? '' : String(value).replace('.', ',');
  const [text, setText] = useState(shown);
  const read = (raw: string) => {
    const clean = raw.replace(/\s/g, '').replace(',', '.');
    return clean && Number(clean) >= 0 ? Math.round(Number(clean) * 100) / 100 : null;
  };
  useEffect(() => { setText(current => (read(current) === value ? current : shown)); }, [value, shown]);
  return <input value={text} inputMode="decimal" autoComplete="off" aria-label={label} placeholder={placeholder} disabled={disabled} onChange={e => { setText(e.target.value); onChange(read(e.target.value)); }} className={`${field} text-right tabular-nums ${missing ? 'border-amber-500 bg-amber-50 dark:bg-amber-950' : ''}`} />;
}

function Stock({ value, needed, block }: { value: number; needed: number; block?: boolean }) {
  const tone = value <= 0 ? 'text-red-700 dark:text-red-400' : value < needed ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400';
  return <span className={`text-xs font-semibold ${tone} ${block ? 'block' : ''}`}>{value <= 0 ? 'Rupture' : `${value} en stock`}</span>;
}
