import ReactMarkdown from 'react-markdown';
import { ChevronRight, FileText, Package, Plus } from 'lucide-react';
import { ProductImg } from '../ProductImg';
import { formatMoney } from '../../utils/format';
import { DOC_LABEL, docPath, docStatus, type HomeDoc } from '../../utils/homeData';
import type { NavModule } from '../../lib/navigation';
import type { Product } from '../../types';

export type Piece = { kind: 'text' | 'barcode' | 'doc' | 'page'; value: string };

const TAG = /\[(BARCODE|DOC|PAGE):\s*([^\]\n]+?)\s*\]/g;

/** « : 1404 DH (3 en stock) » right after a product's tag: its card already says it. */
const REPEATED = /^[ \t]*[:–—(-][^\n]*(?:\bdhs?\b|\bmad\b|stock|درهم)[^\n]*/i;

/** Splits an answer into words and the cards it asks for. */
export function splitAnswer(text: string, writing = false): Piece[] {
  // While it is being written, a tag cut in half is held back.
  const source = writing ? text.replace(/\[[A-Z]*(:[^\]\n]*)?$/, '') : text;
  const pieces: Piece[] = [];
  let at = 0;
  const words = (s: string) => {
    // What is left of a list line whose only content was a tag.
    const kept = s.replace(/^[ \t]*(?:[-*•]|\d+[.)])[ \t]*$/gm, '').trim();
    if (kept) pieces.push({ kind: 'text', value: kept });
  };
  for (const m of source.matchAll(TAG)) {
    words(source.slice(at, m.index));
    const kind = m[1].toLowerCase() as Piece['kind'];
    if (!pieces.some(p => p.kind === kind && p.value === m[2])) pieces.push({ kind, value: m[2] });
    at = m.index! + m[0].length;
    if (kind === 'barcode') at += source.slice(at).match(REPEATED)?.[0].length ?? 0;
  }
  words(source.slice(at));
  return pieces;
}

const card = 'flex w-full items-center gap-2.5 rounded-xl border border-border bg-background p-2 text-start';

interface Props {
  text: string;
  writing: boolean;
  products: Map<string, Product>;
  docs: Map<string, HomeDoc>;
  modules: NavModule[];
  price: (p: Product) => number;
  stock: (p: Product) => number;
  onOpen: (to: string) => void;
  onAdd?: (p: Product) => void;
}

export function AssistantAnswer({ text, writing, products, docs, modules, price, stock, onOpen, onAdd }: Props) {
  return (
    <div className="space-y-2" dir="auto">
      {splitAnswer(text, writing).map((piece, i) => {
        if (piece.kind === 'text') {
          return (
            <div key={i} dir="auto" className="prose prose-sm max-w-none break-words text-foreground dark:prose-invert prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-0.5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
              <ReactMarkdown>{piece.value}</ReactMarkdown>
            </div>
          );
        }
        if (piece.kind === 'barcode') {
          const p = products.get(piece.value);
          if (!p) return <p key={i} className="font-mono text-xs text-muted-foreground">{piece.value}</p>;
          const left = stock(p);
          return (
            <div key={i} dir="ltr" className={card}>
              <button onClick={() => onOpen(`/product/${encodeURIComponent(p.barcode)}`)} className="flex min-w-0 flex-1 items-center gap-2.5 text-start">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-white">
                  <ProductImg image={p.image} alt="" className="h-full w-full object-contain" fallback={<Package className="h-5 w-5 text-slate-400" aria-hidden="true" />} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-sm font-medium leading-tight text-foreground">{p.name}</span>
                  <span className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-bold tabular-nums text-foreground">{formatMoney(price(p))}</span>
                    <span className={`text-xs font-medium ${left > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}`}>{left > 0 ? `${left} en stock` : 'Sur commande'}</span>
                  </span>
                </span>
              </button>
              {onAdd && (
                <button onClick={() => onAdd(p)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary hover:bg-primary/20" aria-label={`Ajouter ${p.name} au devis`} title="Ajouter au devis"><Plus className="h-5 w-5" /></button>
              )}
            </div>
          );
        }
        if (piece.kind === 'doc') {
          const d = docs.get(piece.value);
          if (!d) return <p key={i} className="text-sm text-foreground">{piece.value}</p>;
          return (
            <button key={i} dir="ltr" onClick={() => onOpen(docPath(d))} className={`${card} hover:bg-secondary`}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><FileText className="h-4 w-4" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">{d.client}</span>
                <span className="block truncate text-xs text-muted-foreground">{DOC_LABEL[d.type]} {d.number} · {docStatus(d).label}</span>
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{formatMoney(d.total)}</span>
            </button>
          );
        }
        // Only pages of this user's own menu: the model may write anything.
        const page = modules.flatMap(m => m.items).find(item => item.to === piece.value);
        return page ? (
          <button key={i} onClick={() => onOpen(page.to)} className={`${card} min-h-11 px-3 hover:bg-secondary`}>
            <span className="flex-1 text-sm font-medium text-foreground">{page.label}</span><ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </button>
        ) : null;
      })}
    </div>
  );
}
