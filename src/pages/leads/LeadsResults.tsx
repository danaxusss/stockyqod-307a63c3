import { useState } from 'react';
import { EmptyState, fieldAuto, panel, td, tdNum, tfootRow, th, theadRow, thRight } from '../../components/backoffice/BackOfficeUi';
import { formatMoney } from '../../utils/format';
import { leadValue, resultsBySite } from '../../utils/leadLogic';
import type { LeadsViewProps } from './leadsUi';

const share = (part: number, whole: number) => (whole ? `(${Math.round((part / whole) * 100)} %)` : '');

export function LeadsResults({ data }: LeadsViewProps) {
  const [days, setDays] = useState(30);
  const from = Date.now() - days * 86_400_000;
  const leads = data.leads.filter(l => new Date(l.received_at).getTime() >= from);
  const rows = resultsBySite(leads, l => leadValue(l, data.products, data.quote_totals));
  const total = rows.reduce((t, r) => ({ received: t.received + r.received, quoted: t.quoted + r.quoted, won: t.won + r.won, amount: t.amount + r.amount }), { received: 0, quoted: 0, won: 0, amount: 0 });
  const lost = new Map<string, number>();
  for (const l of leads) if (l.status === 'perdu') lost.set(l.lost_reason || 'Sans raison', (lost.get(l.lost_reason || 'Sans raison') || 0) + 1);

  return (
    <div className="space-y-5">
      <select className={fieldAuto} aria-label="Période" value={days} onChange={e => setDays(Number(e.target.value))}>
        <option value={30}>30 derniers jours</option><option value={90}>90 derniers jours</option><option value={365}>12 derniers mois</option>
      </select>
      {rows.length === 0 ? <div className={panel}><EmptyState title="Aucun lead sur cette période" /></div> : (
        <div className={`${panel} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className={theadRow}><tr><th className={th}>Site</th><th className={thRight}>Leads</th><th className={`${thRight} hidden sm:table-cell`}>Devis faits</th><th className={thRight}>Gagnés</th><th className={thRight}>Montant gagné</th></tr></thead>
            <tbody className="divide-y divide-border">
              {rows.map(r => (
                <tr key={r.site}>
                  <td className={td}>{r.site}</td><td className={tdNum}>{r.received}</td>
                  <td className={`${tdNum} hidden sm:table-cell`}>{r.quoted} <span className="text-muted-foreground">{share(r.quoted, r.received)}</span></td>
                  <td className={tdNum}>{r.won} <span className="hidden text-muted-foreground sm:inline">{share(r.won, r.received)}</span></td>
                  <td className={tdNum}>{formatMoney(r.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className={tfootRow}><td className={td}>Total</td><td className={tdNum}>{total.received}</td><td className={`${tdNum} hidden sm:table-cell`}>{total.quoted}</td><td className={tdNum}>{total.won}</td><td className={tdNum}>{formatMoney(total.amount)}</td></tr></tfoot>
          </table>
        </div>
      )}
      {lost.size > 0 && (
        <section className={panel}>
          <h2 className="border-b border-border px-4 py-3 font-semibold">Pourquoi des leads sont perdus</h2>
          <ul className="divide-y divide-border">{[...lost].sort((a, b) => b[1] - a[1]).map(([reason, count]) => <li key={reason} className="flex justify-between px-4 py-2.5 text-sm"><span>{reason}</span><span className="tabular-nums">{count}</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}
