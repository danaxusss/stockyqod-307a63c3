import { ChevronDown, ExternalLink, PencilRuler, Trash2 } from 'lucide-react';
import { PLANNER_PATH } from '../../lib/navigation';
import type { KioskCustomItem, KioskPlanDetails, KioskRequestItem } from '../../utils/kioskService';
import { ZONE_LABELS, customSize, planByZone, rangePrice } from '../../utils/configurator';

const money = (value: number) => new Intl.NumberFormat('fr-MA', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(value);

/** Where the client placed each product: one block per floor and zone. */
export function KioskRequestPlan({ plan, items, custom, requestId }: { plan: KioskPlanDetails; items: KioskRequestItem[]; custom: KioskCustomItem[]; requestId?: string }) {
  const zones = planByZone(plan, items, custom);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {plan.floors.map(floor => `${floor.name} : ${[floor.kitchen ? `cuisine ${floor.kitchen} m²` : '', floor.dining ? `salle ${floor.dining} m²` : ''].filter(Boolean).join(', ')}`).join(' · ')}
        </p>
        <div className="flex flex-wrap gap-2">
        {/* A new tab: what is typed in this request stays as it is. */}
        {requestId && <a href={`${PLANNER_PATH}/demande/${requestId}`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg border px-4 text-sm font-semibold hover:bg-accent"><PencilRuler className="h-4 w-4" />Ouvrir dans le planificateur</a>}
        {plan.url && <a href={plan.url} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg border px-4 text-sm font-semibold hover:bg-accent"><ExternalLink className="h-4 w-4" />Voir le plan 2D et 3D</a>}
        </div>
      </div>
      {/* Native <details>: a button would stop working in the disabled fieldset of a converted request. */}
      {zones.length > 0 && <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-semibold hover:bg-muted [&::-webkit-details-marker]:hidden">
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />Détail des produits par zone
        </summary>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {zones.map(zone => (
            <div key={`${zone.floor}-${zone.zone}`} className="rounded-lg border p-3">
              <div className="flex items-baseline justify-between gap-3 text-sm font-semibold"><span>{[zone.floor, zone.zone].filter(Boolean).join(' · ')}</span><span className="whitespace-nowrap">{money(zone.total)} DH</span></div>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                {zone.lines.map((line, index) => <li key={index} className="flex justify-between gap-3"><span className="min-w-0">{line.name}</span><span className="shrink-0">× {line.quantity}</span></li>)}
              </ul>
              {zone.unpriced > 0 && <p className="mt-2 text-xs font-medium text-amber-700">{zone.unpriced} produit(s) sans prix, non compté(s).</p>}
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Quantités du plan envoyé par le client, aux prix de la demande.</p>
      </details>}
    </div>
  );
}

/** Products to price before the quote: added by the client, or furniture chosen by range. */
export function KioskCustomItems({ items, onChange }: { items: KioskCustomItem[]; onChange: (items: KioskCustomItem[]) => void }) {
  const patch = (index: number, values: Partial<KioskCustomItem>) => onChange(items.map((item, i) => i === index ? { ...item, ...values } : item));
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">Hors catalogue, à vérifier et à chiffrer</p>
      {items.map((item, index) => (
        <div key={item.id || index} className={`grid items-center gap-3 rounded-xl border p-3 md:grid-cols-[minmax(0,1fr)_90px_130px_40px] ${item.unit_price === null ? 'border-amber-300 bg-amber-50/60' : ''}`}>
          <div className="min-w-0">
            <input value={item.name} maxLength={120} onChange={e => patch(index, { name: e.target.value })} aria-label="Nom du produit" className="field" />
            <div className="mt-1 text-xs text-muted-foreground">{[customSize(item), item.floor_name, item.zone ? ZONE_LABELS[item.zone] : ''].filter(Boolean).join(' · ')}</div>
            {rangePrice(item.name) && <div className="mt-0.5 text-xs font-medium text-amber-800">Prix habituel de cette gamme : {rangePrice(item.name)}</div>}
          </div>
          <label className="block text-[11px] font-medium text-muted-foreground">Qté<input type="number" min={1} max={999} value={item.quantity} onChange={e => patch(index, { quantity: Math.max(1, Math.min(999, Math.floor(Number(e.target.value)) || 1)) })} className="field mt-1.5" /></label>
          <label className="block text-[11px] font-medium text-muted-foreground">Prix unitaire (DH)<input type="number" min={0} step="0.01" placeholder="À chiffrer" value={item.unit_price ?? ''} onChange={e => patch(index, { unit_price: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0) })} className="field mt-1.5" /></label>
          <button type="button" aria-label={`Retirer ${item.name}`} onClick={() => onChange(items.filter((_, i) => i !== index))} className="rounded-lg p-2 text-red-600 hover:bg-red-50 md:mt-5"><Trash2 className="h-4 w-4" /></button>
        </div>
      ))}
    </div>
  );
}
