import { supabase } from './supabaseClient';
import { ownedQuotesFilter, type QuoteOwner } from './quoteOwnership';
import { Quote, QuoteTemplate, CustomerInfo, QuoteItem } from '../types';
import { getCompanyContext } from './supabaseCompanyFilter';
import { readAll } from './readAll';
import { hydrateItemCosts } from './productCosts';
import { writeTolerant } from './schemaFallback';

type QuoteRow = {
  id: string;
  quote_number: string;
  command_number: string | null;
  created_at: string;
  updated_at: string;
  status: string;
  customer_info: unknown;
  items: unknown;
  total_amount: number;
  notes: string | null;
  notes2?: string | null;
  quote_date?: string | null;
  company_id?: string | null;
  issuing_company_id?: string | null;
  created_by: string | null;
  tva_rate?: number | string | null;
};

/** What the server holds for a quote, to compare with a version kept on a device. */
export type QuoteServerState = Pick<QuoteRow, 'updated_at' | 'status' | 'customer_info' | 'items' | 'total_amount' | 'notes'>;

type TemplateRow = {
  id: string;
  name: string;
  file_data: string;
  file_type: string;
  uploaded_at: string;
  is_active: boolean;
};

function mapQuoteRow(row: QuoteRow): Quote {
  const items = (Array.isArray(row.items) ? row.items : []) as QuoteItem[];
  return {
    id: row.id,
    quoteNumber: row.quote_number,
    commandNumber: row.command_number || undefined,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    status: row.status as 'draft' | 'final',
    customer: row.customer_info as CustomerInfo,
    items: items.map((item: QuoteItem) => ({
      ...item,
      addedAt: new Date(item.addedAt)
    })),
    totalAmount: Number(row.total_amount),
    notes: row.notes || undefined,
    notes2: row.notes2 || undefined,
    quote_date: row.quote_date || undefined,
    company_id: row.company_id || undefined,
    issuing_company_id: row.issuing_company_id || undefined,
    createdBy: row.created_by || undefined,
    tva_rate: row.tva_rate !== null && row.tva_rate !== undefined && row.tva_rate !== '' ? Number(row.tva_rate) : undefined,
  };
}

/**
 * The company whose letterhead (logo, ICE, address) a quote is printed on:
 * the company it was made for, else the user's own.
 */
export function quoteCompanyId(quote: Pick<Quote, 'company_id' | 'issuing_company_id'> | null | undefined): string | undefined {
  return quote?.issuing_company_id || quote?.company_id || getCompanyContext().companyId || undefined;
}

export class SupabaseQuotesService {
  static async saveQuote(quote: Quote): Promise<void> {
    const { companyId } = getCompanyContext();
    const storedUser = localStorage.getItem('inventory_current_user');
    let createdBy: string | null = null;
    if (storedUser) {
      try { createdBy = JSON.parse(storedUser)?.username || null; } catch { /* ignore */ }
    }
    const quoteData: Record<string, unknown> = {
      id: quote.id,
      quote_number: quote.quoteNumber,
      command_number: quote.commandNumber || null,
      created_at: quote.createdAt.toISOString(),
      updated_at: quote.updatedAt.toISOString(),
      status: quote.status,
      customer_info: quote.customer as unknown as import('@/integrations/supabase/types').Json,
      items: quote.items as unknown as import('@/integrations/supabase/types').Json,
      total_amount: quote.totalAmount,
      notes: quote.notes || null,
      // Whoever created the quote keeps it; the signed-in user only for a new one.
      created_by: quote.createdBy || createdBy,
    };
    if (quote.notes2 !== undefined) quoteData.notes2 = quote.notes2 || null;
    if (quote.quote_date !== undefined) quoteData.quote_date = quote.quote_date || null;
    // The VAT rate the quote was priced with (kept when the company rate changes).
    if (quote.tva_rate !== undefined && quote.tva_rate !== null) quoteData.tva_rate = quote.tva_rate;
    // A quote stays with the company it was made for, whoever edits it.
    const owner = quote.company_id || companyId;
    if (owner) quoteData.company_id = owner;

    // Before the billing compliance migration the column does not exist.
    const { error } = await writeTolerant(quoteData, ['tva_rate'], payload => (supabase
      .from('quotes') as any)
      .upsert(payload, { onConflict: 'id', ignoreDuplicates: false }));

    if (error) {
      throw new Error(`Failed to save quote: ${error.message}`);
    }
  }

  /** Null when the server has no such quote. */
  static async getServerState(id: string): Promise<QuoteServerState | null> {
    const { data, error } = await (supabase.from('quotes') as any)
      .select('updated_at, status, customer_info, items, total_amount, notes')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(`Failed to read quote: ${error.message}`);
    return (data as QuoteServerState) || null;
  }

  static async updateQuoteStatus(id: string, status: string): Promise<void> {
    const { companyId, bypassFilter } = getCompanyContext();
    let q = (supabase.from('quotes') as any)
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (!bypassFilter && companyId) q = q.eq('company_id', companyId);
    const { error } = await q;
    if (error) throw new Error(`Failed to update quote status: ${error.message}`);
  }

  static async getQuote(id: string): Promise<Quote | null> {
    const { companyId, bypassFilter } = getCompanyContext();
    let q = (supabase.from('quotes') as any).select('*').eq('id', id);
    if (!bypassFilter && companyId) q = q.eq('company_id', companyId);
    const { data, error } = await q.single();

    if (error) {
      if (error.code === 'PGRST116') return null;
      throw new Error(`Failed to fetch quote: ${error.message}`);
    }

    if (!data) return null;
    const quote = mapQuoteRow(data as unknown as QuoteRow);
    // Lines no longer store the purchase price: the margin tools get the
    // catalogue's (none for resellers).
    return { ...quote, items: await hydrateItemCosts(quote.items) };
  }

  /**
   * Every quote of the company, newest first. `ownedBy` keeps only a
   * salesperson's quotes: created by them or naming them as seller (see
   * quoteOwnership.ts; the home page and the search use the same rule).
   */
  static async getAllQuotes(filterBySalesPerson?: string, options: { ownedBy?: QuoteOwner } = {}): Promise<Quote[]> {
    const { companyId, bypassFilter } = getCompanyContext();
    let rows: QuoteRow[];
    try {
      rows = await readAll<QuoteRow>(() => {
        // Only actual quotes — BLs/proformas/invoices have their own service
        let query = (supabase.from('quotes') as any).select('*')
          .or('document_type.eq.quote,document_type.is.null');
        if (!bypassFilter && companyId) query = query.eq('company_id', companyId);
        if (filterBySalesPerson) query = query.eq('customer_info->>salesPerson', filterBySalesPerson);
        if (options.ownedBy) query = query.or(ownedQuotesFilter(options.ownedBy));
        return query.order('created_at', { ascending: false });
      });
    } catch (error) {
      throw new Error(`Failed to fetch quotes: ${(error as { message?: string })?.message || error}`);
    }
    return rows.map(row => mapQuoteRow(row));
  }

  /** The quotes of the account since `from`, as kept on the device (accountSync.ts). */
  private static accountQuotes(columns: string, { from, ownedBy }: { from: string; ownedBy?: QuoteOwner }) {
    const { companyId, bypassFilter } = getCompanyContext();
    let query = (supabase.from('quotes') as any).select(columns)
      .or('document_type.eq.quote,document_type.is.null')
      .gte('created_at', from);
    if (!bypassFilter && companyId) query = query.eq('company_id', companyId);
    if (ownedBy) query = query.or(ownedQuotesFilter(ownedBy));
    return query;
  }

  static async changedQuotes(options: { from: string; since: string | null; ownedBy?: QuoteOwner }): Promise<Quote[]> {
    const rows = await readAll<QuoteRow>(() => {
      const query = SupabaseQuotesService.accountQuotes('*', options);
      return options.since ? query.gte('updated_at', options.since) : query;
    });
    return rows.map(row => mapQuoteRow(row));
  }

  static async quoteIds(options: { from: string; ownedBy?: QuoteOwner }): Promise<string[]> {
    return (await readAll<{ id: string }>(() => SupabaseQuotesService.accountQuotes('id', options))).map(row => row.id);
  }

  static async deleteQuote(id: string): Promise<void> {
    const { companyId, bypassFilter } = getCompanyContext();
    let q = (supabase.from('quotes') as any).delete().eq('id', id);
    if (!bypassFilter && companyId) q = q.eq('company_id', companyId);
    const { error } = await q;
    if (error) throw new Error(`Failed to delete quote: ${error.message}`);
  }

  static async searchQuotes(query: string, filterBySalesPerson?: string): Promise<Quote[]> {
    const { companyId, bypassFilter } = getCompanyContext();
    let supabaseQuery = (supabase.from('quotes') as any)
      .select('*')
      .or(`quote_number.ilike.%${query}%,customer_info->>fullName.ilike.%${query}%,customer_info->>phoneNumber.ilike.%${query}%`)
      .or('document_type.eq.quote,document_type.is.null');

    if (!bypassFilter && companyId) supabaseQuery = supabaseQuery.eq('company_id', companyId);
    if (filterBySalesPerson) {
      supabaseQuery = supabaseQuery.eq('customer_info->>salesPerson', filterBySalesPerson);
    }

    const { data, error } = await supabaseQuery.order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to search quotes: ${error.message}`);
    }

    return (data || []).map(row => mapQuoteRow(row as unknown as QuoteRow));
  }

  // Template management
  static async saveQuoteTemplate(template: QuoteTemplate): Promise<void> {
    if (template.isActive) {
      await this.deactivateAllTemplates();
    }

    const templateData = {
      id: template.id,
      name: template.name,
      file_data: btoa(String.fromCharCode(...new Uint8Array(template.fileData))),
      file_type: template.fileType,
      uploaded_at: template.uploadedAt.toISOString(),
      is_active: template.isActive
    };

    const { error } = await supabase
      .from('quote_templates')
      .upsert(templateData, { onConflict: 'id', ignoreDuplicates: false });

    if (error) {
      throw new Error(`Failed to save template: ${error.message}`);
    }
  }

  static async getQuoteTemplates(): Promise<QuoteTemplate[]> {
    const { data, error } = await supabase
      .from('quote_templates')
      .select('*')
      .order('uploaded_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch templates: ${error.message}`);
    }

    return (data || []).map(row => {
      const r = row as unknown as TemplateRow;
      const binary = atob(r.file_data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return {
        id: r.id,
        name: r.name,
        fileData: bytes.buffer,
        fileType: r.file_type,
        uploadedAt: new Date(r.uploaded_at),
        isActive: r.is_active
      };
    });
  }

  static async getActiveQuoteTemplate(): Promise<QuoteTemplate | null> {
    const { data, error } = await supabase
      .from('quote_templates')
      .select('*')
      .eq('is_active', true)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to fetch active template: ${error.message}`);
    }

    if (!data) return null;

    const r = data as unknown as TemplateRow;
    const binary = atob(r.file_data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return {
      id: r.id,
      name: r.name,
      fileData: bytes.buffer,
      fileType: r.file_type,
      uploadedAt: new Date(r.uploaded_at),
      isActive: r.is_active
    };
  }

  static async deleteQuoteTemplate(id: string): Promise<void> {
    const { error } = await supabase
      .from('quote_templates')
      .delete()
      .eq('id', id);

    if (error) {
      throw new Error(`Failed to delete template: ${error.message}`);
    }
  }

  static async setActiveTemplate(templateId: string): Promise<void> {
    await this.deactivateAllTemplates();

    const { error } = await supabase
      .from('quote_templates')
      .update({ is_active: true })
      .eq('id', templateId);

    if (error) {
      throw new Error(`Failed to set active template: ${error.message}`);
    }
  }

  private static async deactivateAllTemplates(): Promise<void> {
    const { error } = await supabase
      .from('quote_templates')
      .update({ is_active: false })
      .eq('is_active', true);

    if (error) {
      throw new Error(`Failed to deactivate templates: ${error.message}`);
    }
  }

  static async getQuoteStats(): Promise<{
    totalQuotes: number;
    totalValue: number;
    draftQuotes: number;
    finalQuotes: number;
    averageValue: number;
  }> {
    const { companyId, bypassFilter } = getCompanyContext();
    let q = (supabase.from('quotes') as any)
      .select('status, total_amount')
      .or('document_type.eq.quote,document_type.is.null');
    if (!bypassFilter && companyId) q = q.eq('company_id', companyId);
    const { data, error } = await q;

    if (error) {
      throw new Error(`Failed to fetch quote stats: ${error.message}`);
    }

    const quotes = data || [];
    const totalQuotes = quotes.length;
    const totalValue = quotes.reduce((sum, q) => sum + Number(q.total_amount), 0);
    const draftQuotes = quotes.filter(q => q.status === 'draft').length;
    const finalQuotes = quotes.filter(q => q.status === 'final').length;
    const averageValue = totalQuotes > 0 ? totalValue / totalQuotes : 0;

    return { totalQuotes, totalValue, draftQuotes, finalQuotes, averageValue };
  }
}
