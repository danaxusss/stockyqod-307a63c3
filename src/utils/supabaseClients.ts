import { supabase } from './supabaseClient';
import { getCompanyContext } from './supabaseCompanyFilter';
import { readAll, type Pageable } from './readAll';
import { ilikePattern } from './commandSearch';
import { copiedClients, fold } from './accountCopy';
import { orDeviceCopy } from './network';
import { writeTolerant } from './schemaFallback';

// clients.is_individual comes with 20261125120000_billing_compliance.sql:
// before it runs, clients are saved without it.
const NEW_CLIENT_COLUMNS = ['is_individual'];

/**
 * The or() filter of the client search. The typed text is escaped: a comma or
 * parenthesis in a name ("Dar Zitoun (Fès)") would otherwise break the
 * filter, and the search would fail without a word.
 */
export function clientSearchFilter(query: string): string {
  const pattern = ilikePattern(query);
  return `full_name.ilike.${pattern},phone_number.ilike.${pattern},client_code.ilike.${pattern}`;
}

export interface Client {
  id: string;
  full_name: string;
  phone_number: string;
  address: string;
  city: string;
  ice: string;
  email: string;
  client_code?: string;
  company_id?: string;
  /** Private person: their invoices need no ICE. */
  is_individual?: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateClientRequest {
  full_name: string;
  phone_number: string;
  address?: string;
  city?: string;
  ice?: string;
  email?: string;
  is_individual?: boolean;
}

export interface UpdateClientRequest {
  full_name?: string;
  phone_number?: string;
  address?: string;
  city?: string;
  ice?: string;
  email?: string;
  is_individual?: boolean;
}

export class SupabaseClientsService {
  static async getAllClients(): Promise<Client[]> {
    const { companyId, isSuperAdmin } = getCompanyContext();
    return orDeviceCopy(() => readAll<Client>(() => {
      let query = supabase.from('clients').select('*').order('created_at', { ascending: false });
      if (!isSuperAdmin && companyId) query = query.eq('company_id', companyId);
      return query as unknown as Pageable<Client>;
    }), copiedClients);
  }

  /** For the copy kept on the device: clients changed since then (all without a date). */
  static async changedClients(since: string | null): Promise<Client[]> {
    const { companyId, isSuperAdmin } = getCompanyContext();
    return readAll<Client>(() => {
      let query = supabase.from('clients').select('*');
      if (!isSuperAdmin && companyId) query = query.eq('company_id' as never, companyId as never);
      if (since) query = query.gte('updated_at', since);
      return query as unknown as Pageable<Client>;
    });
  }

  static async clientIds(): Promise<string[]> {
    const { companyId, isSuperAdmin } = getCompanyContext();
    const rows = await readAll<{ id: string }>(() => {
      let query = supabase.from('clients').select('id');
      if (!isSuperAdmin && companyId) query = query.eq('company_id' as never, companyId as never);
      return query as unknown as Pageable<{ id: string }>;
    });
    return rows.map(row => row.id);
  }

  // Client base is shared globally — search across all companies to avoid duplicates
  static async searchClients(query: string): Promise<Client[]> {
    const q = query.trim();
    if (!q) return [];
    return orDeviceCopy(async () => {
      const { data, error } = await supabase
        .from('clients')
        .select('*')
        .or(clientSearchFilter(q))
        .order('full_name')
        .limit(10);
      if (error) throw error;
      return (data || []) as Client[];
    }, async () => {
      const wanted = fold(q);
      return (await copiedClients())
        ?.filter(client => [client.full_name, client.phone_number, client.client_code].some(value => fold(value).includes(wanted)))
        .sort((a, b) => a.full_name.localeCompare(b.full_name, 'fr'))
        .slice(0, 10);
    });
  }

  // Global phone lookup — phone numbers are unique across the entire client base
  static async getClientByPhone(phone: string): Promise<Client | null> {
    const { data, error } = await supabase
      .from('clients')
      .select('*')
      .eq('phone_number', phone)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  // Find clients with a similar name but a different phone number (duplicate detection)
  static async findSimilarByName(name: string, excludePhone?: string): Promise<Client[]> {
    const q = name.trim();
    if (!q || q.length < 3) return [];
    let query = supabase
      .from('clients')
      .select('*')
      .ilike('full_name', `%${q}%`)
      .limit(5);
    if (excludePhone) query = query.neq('phone_number', excludePhone);
    const { data, error } = await query;
    if (error) return [];
    return data || [];
  }

  static async upsertClient(client: CreateClientRequest): Promise<Client> {
    const { companyId } = getCompanyContext();
    const { data, error } = await supabase
      .from('clients')
      .upsert(
        {
          full_name: client.full_name,
          phone_number: client.phone_number,
          address: client.address || '',
          city: client.city || '',
          ice: client.ice || '',
          email: client.email || '',
          ...(companyId ? { company_id: companyId } : {}),
        },
        { onConflict: 'phone_number' }
      )
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  static async createClient(client: CreateClientRequest): Promise<Client> {
    const { companyId } = getCompanyContext();

    // Generate client_code atomically via RPC
    const firstLetter = (client.full_name?.trim()?.[0] || 'X').toUpperCase();
    let clientCode: string | undefined;
    try {
      const { data: codeData } = await (supabase.rpc as any)('next_client_code', { p_first_letter: firstLetter });
      if (codeData) clientCode = codeData as string;
    } catch { /* non-fatal — proceed without code */ }

    const row: Record<string, unknown> = {
      full_name: client.full_name,
      phone_number: client.phone_number,
      address: client.address || '',
      city: client.city || '',
      ice: client.ice || '',
      email: client.email || '',
      ...(clientCode ? { client_code: clientCode } : {}),
      ...(companyId ? { company_id: companyId } : {}),
      ...(client.is_individual !== undefined ? { is_individual: client.is_individual } : {}),
    };
    const { data, error } = await writeTolerant(row, NEW_CLIENT_COLUMNS,
      payload => supabase.from('clients').insert(payload as never).select().single());
    if (error) throw error;
    return data as Client;
  }

  static async updateClient(id: string, updates: UpdateClientRequest): Promise<Client> {
    const { companyId, isSuperAdmin } = getCompanyContext();
    const { data, error } = await writeTolerant({ ...updates }, NEW_CLIENT_COLUMNS, payload => {
      let query = supabase.from('clients').update(payload as never).eq('id', id);
      if (!isSuperAdmin && companyId) query = query.eq('company_id', companyId);
      return query.select().single();
    });
    if (error) throw error;
    return data as Client;
  }

  static async smartUpsertClient(client: CreateClientRequest): Promise<Client> {
    const existing = await SupabaseClientsService.getClientByPhone(client.phone_number);
    if (existing) {
      // Update name/address fields; if no code yet, assign one
      const updates: UpdateClientRequest & { client_code?: string } = {
        full_name: client.full_name,
        address: client.address || existing.address,
        city: client.city || existing.city,
        ice: client.ice || existing.ice,
        email: client.email || existing.email,
      };
      if (!existing.client_code) {
        const firstLetter = (client.full_name?.trim()?.[0] || 'X').toUpperCase();
        try {
          const { data: codeData } = await (supabase.rpc as any)('next_client_code', { p_first_letter: firstLetter });
          if (codeData) (updates as any).client_code = codeData as string;
        } catch { /* non-fatal */ }
      }
      return SupabaseClientsService.updateClient(existing.id, updates);
    }
    return SupabaseClientsService.createClient(client);
  }

  static async assignClientCode(clientId: string, firstLetter: string): Promise<string | null> {
    const { companyId, isSuperAdmin } = getCompanyContext();
    try {
      const { data: codeData } = await (supabase.rpc as any)('next_client_code', { p_first_letter: firstLetter });
      if (!codeData) return null;
      let q = supabase.from('clients').update({ client_code: codeData }).eq('id', clientId);
      if (!isSuperAdmin && companyId) q = q.eq('company_id', companyId);
      await q;
      return codeData as string;
    } catch {
      return null;
    }
  }

  static async deleteClient(id: string): Promise<void> {
    const { companyId, isSuperAdmin } = getCompanyContext();
    let query = supabase.from('clients').delete().eq('id', id);
    if (!isSuperAdmin && companyId) query = query.eq('company_id', companyId);
    const { error } = await query;
    if (error) throw error;
  }
}
