import type { Lead, LeadsData } from '../../utils/leadsService';
import { hasReplied, isLate, since, STATUS_LABELS } from '../../utils/leadLogic';

/** What every Leads view receives from the page. */
export interface LeadsViewProps {
  data: LeadsData;
  /** Reads the leads again, quietly. */
  reload: () => Promise<void>;
  /** Puts a lead just changed by the server back in the lists. */
  onLead: (lead: Lead, removed?: boolean) => void;
}

const TONES = {
  neutral: 'bg-secondary text-foreground/80',
  red: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300',
  amber: 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300',
  green: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300',
};

export function Tag({ tone = 'neutral', children }: { tone?: keyof typeof TONES; children: React.ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}

const STATUS_TONES: Record<Lead['status'], keyof typeof TONES> = { nouveau: 'blue', discussion: 'neutral', devis: 'amber', gagne: 'green', perdu: 'red' };

export function LeadTags({ lead, status = true }: { lead: Lead; status?: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Tag>{lead.site}</Tag>
      {lead.other_sites.length > 0 && <Tag tone="amber">{lead.other_sites.length + 1} sites</Tag>}
      {lead.box === 'verifier' ? <Tag tone="amber">À vérifier</Tag> : status && <Tag tone={STATUS_TONES[lead.status]}>{STATUS_LABELS[lead.status]}</Tag>}
      {lead.hot && lead.status !== 'gagne' && lead.status !== 'perdu' && <Tag tone="red">Chaud</Tag>}
    </span>
  );
}

export function Waiting({ lead, data }: { lead: Lead; data: LeadsData }) {
  const late = isLate(lead, data.settings), replied = hasReplied(lead);
  return (
    <span className={`shrink-0 text-xs ${late || replied ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}>
      {replied ? 'A répondu' : late ? `Attend ${since(lead.last_inbound_at || lead.received_at)}` : since(lead.received_at)}
    </span>
  );
}

export const leadTitle = (lead: Lead) => lead.name || lead.email || lead.phone || 'Client sans nom';
