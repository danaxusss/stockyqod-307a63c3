import { useState, type ReactNode } from 'react';
import { ClientDropdown } from '../../components/ClientDropdown';
import { ClientFormModal } from '../../components/ClientFormModal';
import type { PlannerCustomer } from '../../utils/plannerService';
import type { Client } from '../../utils/supabaseClients';

export const input = 'h-11 w-full rounded-lg border border-border bg-background px-3 text-base sm:text-sm';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-sm font-medium text-muted-foreground">{label}</span>{children}</label>;
}

/** The plan's client: from Stocky's base, or typed by hand, with the seller's own notes. */
export function PlannerClient({ customer, onChange }: { customer: PlannerCustomer; onChange: (values: Partial<PlannerCustomer>) => void }) {
  const [creating, setCreating] = useState<string | null>(null);
  const choose = (client: Client) => onChange({
    client_id: client.id, name: client.full_name, phone: client.phone_number || '', city: client.city || '', email: client.email || '',
  });
  return (
    <>
      <Field label="Nom du client">
        <ClientDropdown value={customer.name} placeholder="Chercher un client ou écrire son nom" className="[&_input]:h-11 [&_input]:text-base sm:[&_input]:text-sm"
          onChange={(client, typed) => (client ? choose(client) : onChange({ name: typed, client_id: '' }))} onCreateNew={query => setCreating(query || '')} />
      </Field>
      {customer.client_id && <p className="-mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">Fiche client de Stocky : son adresse et son ICE iront sur le devis.</p>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Téléphone"><input value={customer.phone} maxLength={40} inputMode="tel" onChange={e => onChange({ phone: e.target.value })} autoComplete="off" className={input} /></Field>
        <Field label="Ville"><input value={customer.city} maxLength={60} onChange={e => onChange({ city: e.target.value })} autoComplete="off" className={input} /></Field>
      </div>
      <Field label="E-mail (facultatif)"><input value={customer.email} maxLength={160} inputMode="email" onChange={e => onChange({ email: e.target.value })} autoComplete="off" className={input} /></Field>

      <section className="space-y-3 rounded-xl border bg-muted/40 p-4">
        <div>
          <h2 className="text-sm font-semibold">Suivi, pour vous</h2>
          <p className="text-sm text-muted-foreground">Le client ne voit jamais ces informations.</p>
        </div>
        <Field label="Budget (DH)"><input value={customer.budget ?? ''} inputMode="numeric" onChange={e => onChange({ budget: Number(e.target.value.replace(/\D/g, '')) || null })} autoComplete="off" className={input} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ouverture prévue"><input type="date" value={customer.opening} onChange={e => onChange({ opening: e.target.value })} className={input} /></Field>
          <Field label="À relancer le"><input type="date" value={customer.follow_up} onChange={e => onChange({ follow_up: e.target.value })} className={input} /></Field>
        </div>
        <Field label="Notes privées"><textarea value={customer.private_note} maxLength={1000} rows={3} onChange={e => onChange({ private_note: e.target.value })} className={`${input} h-auto py-2`} /></Field>
      </section>
      {creating !== null && <ClientFormModal initialName={creating} onClose={() => setCreating(null)} onSave={client => { choose(client); setCreating(null); }} />}
    </>
  );
}
