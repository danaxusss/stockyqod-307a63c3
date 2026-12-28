import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  ArrowDown, ArrowLeft, ArrowUp, Check, ChevronLeft, ChevronRight, Clipboard, Download, ExternalLink, Globe, History, ImageOff,
  Film, LayoutGrid, Link2, Loader2, Map as MapIcon, MonitorSmartphone, PackagePlus, Plus, QrCode, RefreshCw, RotateCw,
  Save, Search, Settings2, ShoppingCart, Sparkles, Star, Trash2, Upload, UserRound, X,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { useIsMobile } from '../../hooks/use-mobile';
import {
  KioskRequestError, KioskService, kioskHasImage, type KioskAdminProduct, type KioskAdminProfile, type KioskChannel, type KioskCompanyOption, type KioskPlannerSettings,
  type KioskLanguage, type KioskShowcaseSlide, type KioskRequestDetail, type KioskRequestItem, type KioskRequestStatus,
  type KioskRequestSummary, type KioskUserOption,
} from '../../utils/kioskService';
import { DEFAULT_KIOSK_ACCENT, isHexColor, readableTextOn } from '../../utils/kioskColors';
import { useQrCode } from '../../hooks/useQrCode';
import { KioskDeviceSetupDialog } from './KioskDeviceSetupDialog';
import { ProductImg } from '../../components/ProductImg';
import { KioskConfiguratorPanel } from './KioskConfiguratorPanel';
import { KioskCustomItems, KioskRequestPlan } from './KioskRequestPlan';

type Tab = 'requests' | 'settings' | 'configurator';

const STATUS_LABELS: Record<KioskRequestStatus, string> = {
  new: 'Nouvelle', assigned: 'Assignée', reviewing: 'En révision', prepared: 'Préparée',
  contacted: 'Client contacté', converted: 'Devis créé', rejected: 'Refusée',
};

const STATUS_STYLES: Record<KioskRequestStatus, string> = {
  new: 'bg-blue-100 text-blue-700', assigned: 'bg-violet-100 text-violet-700',
  reviewing: 'bg-amber-100 text-amber-700', prepared: 'bg-cyan-100 text-cyan-700',
  contacted: 'bg-emerald-100 text-emerald-700', converted: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
};

const EVENT_LABELS: Record<string, string> = {
  submitted: 'Demande reçue', updated: 'Demande modifiée', converted: 'Devis créé',
};

const EMPTY_PROFILE = (companyId = ''): KioskAdminProfile => ({
  company_id: companyId,
  name: 'Kiosque principal',
  enabled: true,
  greeting_title: 'Bienvenue',
  greeting_message: 'Créez votre demande de devis en quelques étapes.',
  logo_url: null,
  accent_color: '#2563eb',
  language: 'fr',
  customer_languages: ['fr', 'en', 'ar'],
  allow_deferred_contact: true,
  success_screen_seconds: 20,
  grid_columns: 0,
  show_prices: true,
  price_mode: 'retail',
  require_email: false,
  show_out_of_stock: true,
  show_availability: false,
  inactivity_timeout_seconds: 180,
  default_assignee_id: null,
  visible_family_ids: [],
  visible_brands: [],
  featured_barcodes: [],
  only_with_images: false,
  only_with_sectors: true,
  showcase_enabled: false,
  showcase_idle_seconds: 45,
  showcase_slide_seconds: 8,
  showcase_builtin: true,
  showcase_slides: [],
  google_review_url: null,
});

/** A website shows no price and sends products whatever their sector. */
const EMPTY_WEBSITE = (companyId = ''): KioskAdminProfile => ({
  ...EMPTY_PROFILE(companyId), name: '', website: '', show_prices: false, only_with_sectors: false, allow_deferred_contact: false,
});

const TEXTS: Record<KioskChannel, { title: string; subtitle: string; refreshed: string; loading: string; failed: string; settings: string }> = {
  kiosk: {
    title: 'Demandes Kiosque', subtitle: 'Collectez, attribuez et transformez les sélections clients en devis.',
    refreshed: 'La file kiosque est à jour.', loading: 'Chargement des demandes kiosque…',
    failed: 'Impossible de charger les demandes kiosque.', settings: 'Liens & réglages',
  },
  website: {
    title: 'Demandes en ligne', subtitle: 'Les demandes de vos sites web et les plans dessinés par vos commerciaux.',
    refreshed: 'Les demandes en ligne sont à jour.', loading: 'Chargement des demandes en ligne…',
    failed: 'Impossible de charger les demandes en ligne.', settings: 'Sites reliés',
  },
};

const NOT_INSTALLED = 'Mise à jour à terminer : exécutez la migration « kiosk_website » dans Supabase, puis redéployez la fonction « kiosk ».';

const SHOWCASE_SLIDE_LIMIT = 20;
const REVIEW_URL_MAX = 500;
const isHttpsUrl = (value: string) => {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
};

const LANGUAGE_OPTIONS: Array<{ value: KioskLanguage; label: string }> = [
  { value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }, { value: 'ar', label: 'العربية' },
];
const FEATURED_LIMIT = 24;

type FeaturedProduct = Pick<KioskAdminProduct, 'barcode' | 'name' | 'brand' | 'image'> & { sector_ids?: string[] | null };

/** Featured product known to carry no sector. */
// A product without the field (added from the search, which does not return
// sectors, or served by an older kiosk function) is unknown, not sectorless.
const lacksSector = (product: FeaturedProduct | undefined) => !!product && 'sector_ids' in product && !(product.sector_ids?.length);

/** "42 produits sans photo sont masqués" / "42 produits n’ont pas de photo". */
function missingPhotosLabel(count: number, hidden: boolean): string {
  if (count === 0) return 'Tous les produits de ce kiosque ont une photo.';
  if (count === 1) return hidden ? '1 produit sans photo est masqué' : '1 produit n’a pas de photo';
  return hidden ? `${count} produits sans photo sont masqués` : `${count} produits n’ont pas de photo`;
}

const money = (value: number) => new Intl.NumberFormat('fr-MA', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value) || 0);

const dateTime = (value: string) => new Intl.DateTimeFormat('fr-MA', {
  dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));

const userLabel = (user?: KioskUserOption | null) =>
  user?.custom_seller_name?.trim() || user?.username || 'Non assigné';

const validPhone = (value: string) => {
  const normalized = value.trim();
  const digitCount = normalized.replace(/\D/g, '').length;
  return /^\+?[0-9\s().-]{7,24}$/.test(normalized) && digitCount >= 7 && digitCount <= 15;
};

const hasCompleteContact = (request: Pick<KioskRequestSummary, 'customer_name' | 'customer_phone' | 'customer_email' | 'kiosk_profile'>) => (
  request.customer_name.trim().length >= 2
  && validPhone(request.customer_phone)
  && (!request.customer_email || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(request.customer_email.trim()))
  && (!request.kiosk_profile?.require_email || !!request.customer_email?.trim())
);

/** Requests to turn into quotes: from the showroom kiosks, or from the websites. */
export default function KioskAdminPage({ channel = 'kiosk' }: { channel?: KioskChannel }) {
  const online = channel === 'website';
  const texts = TEXTS[channel];
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<Tab>('requests');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [profiles, setProfiles] = useState<KioskAdminProfile[]>([]);
  const [companies, setCompanies] = useState<KioskCompanyOption[]>([]);
  const [users, setUsers] = useState<KioskUserOption[]>([]);
  const [canManageProfiles, setCanManageProfiles] = useState(false);
  const [canAssignRequests, setCanAssignRequests] = useState(false);
  const [isSuperadmin, setIsSuperadmin] = useState(false);
  const [requests, setRequests] = useState<KioskRequestSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [status, setStatus] = useState<KioskRequestStatus | 'all'>('all');
  const [site, setSite] = useState('');
  const [selectedRequest, setSelectedRequest] = useState<KioskRequestDetail | null>(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const [savingRequest, setSavingRequest] = useState(false);
  const [editingProfile, setEditingProfile] = useState<KioskAdminProfile | null>(null);
  const [qrProfile, setQrProfile] = useState<KioskAdminProfile | null>(null);
  const [configuratorDirty, setConfiguratorDirty] = useState(false);
  const openTab = (next: Tab) => {
    if (next !== tab && configuratorDirty && !window.confirm('Quitter sans enregistrer les produits du configurateur ?')) return;
    setTab(next);
  };

  const loadBootstrap = useCallback(async () => {
    setError('');
    const data = await KioskService.adminBootstrap();
    setProfiles(data.profiles.filter(profile => !!profile.website === online));
    setCompanies(data.companies);
    setUsers(data.users);
    setCanManageProfiles(data.permissions.can_manage_profiles);
    setCanAssignRequests(data.permissions.can_assign_requests);
    setIsSuperadmin(data.permissions.is_superadmin);
  }, [online]);

  const fetchRequests = useCallback(async (options: { search?: string; status?: KioskRequestStatus | 'all'; website?: string; page?: number } = {}) => {
    try {
      const data = await KioskService.listRequests({ ...options, channel, pageSize: 50 });
      // A server that ignores the channel would show the kiosks' requests here.
      if (online && data.channel !== channel) throw new Error(NOT_INSTALLED);
      setRequests(data.requests);
      setTotal(data.total);
    } catch (err) {
      if (err instanceof KioskRequestError && err.status === 501) throw new Error(NOT_INSTALLED);
      throw err;
    }
  }, [channel, online]);

  const loadRequests = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      await fetchRequests({ search: debouncedSearch, status, website: site, page });
    } finally {
      if (!quiet) setRefreshing(false);
    }
  }, [fetchRequests, debouncedSearch, page, status, site]);

  useEffect(() => {
    Promise.all([loadBootstrap(), fetchRequests()])
      .catch(err => setError(err instanceof Error ? err.message : texts.failed))
      .finally(() => setLoading(false));
  }, [loadBootstrap, fetchRequests, texts]);

  useEffect(() => {
    const timer = setTimeout(() => { setPage(0); setDebouncedSearch(search.trim()); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!loading) loadRequests(true).catch(err => setError(err instanceof Error ? err.message : 'Chargement impossible'));
  }, [debouncedSearch, status, site, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const openRequest = async (requestId: string) => {
    setRequestLoading(true);
    try {
      setSelectedRequest(await KioskService.getRequest(requestId));
    } catch (err) {
      showToast({ type: 'error', title: 'Demande inaccessible', message: err instanceof Error ? err.message : 'Erreur inconnue' });
    } finally {
      setRequestLoading(false);
    }
  };

  const refreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadBootstrap(), loadRequests(true)]);
      showToast({ type: 'success', title: 'Données actualisées', message: texts.refreshed });
    } catch (err) {
      showToast({ type: 'error', title: 'Actualisation impossible', message: err instanceof Error ? err.message : 'Erreur inconnue' });
    } finally {
      setRefreshing(false);
    }
  };

  const saveRequest = async (request = selectedRequest, notify = true) => {
    if (!request) return false;
    if (!request.items.length) {
      showToast({ type: 'error', title: 'Informations manquantes', message: 'Ajoutez au moins un produit à la demande.' });
      return false;
    }
    if (!request.contact_details_pending && !hasCompleteContact(request)) {
      showToast({ type: 'error', title: 'Coordonnées invalides', message: 'Vérifiez le nom, le téléphone et l’adresse e-mail du client.' });
      return false;
    }
    if (request.custom_items?.some(item => !item.name.trim())) {
      showToast({ type: 'error', title: 'Informations manquantes', message: 'Donnez un nom à chaque produit hors catalogue.' });
      return false;
    }
    setSavingRequest(true);
    try {
      await KioskService.updateRequest(request.id, request);
      const fresh = await KioskService.getRequest(request.id);
      setSelectedRequest(fresh);
      await loadRequests(true);
      if (notify) showToast({ type: 'success', title: 'Demande enregistrée', message: `${request.request_number} a été mise à jour.` });
      return true;
    } catch (err) {
      showToast({ type: 'error', title: 'Enregistrement impossible', message: err instanceof Error ? err.message : 'Erreur inconnue' });
      return false;
    } finally {
      setSavingRequest(false);
    }
  };

  const convertRequest = async () => {
    if (!selectedRequest || selectedRequest.quote_id) return;
    if (selectedRequest.contact_details_pending || !hasCompleteContact(selectedRequest)) {
      showToast({ type: 'error', title: 'Coordonnées à compléter', message: 'Complétez et vérifiez les coordonnées du client avant de créer le devis.' });
      return;
    }
    if (selectedRequest.custom_items?.some(item => item.unit_price === null)) {
      showToast({ type: 'error', title: 'Prix à compléter', message: 'Donnez un prix à chaque produit hors catalogue, ou retirez-le, avant de créer le devis.' });
      return;
    }
    if (!window.confirm('Enregistrer les modifications et créer un devis brouillon à partir de cette demande ?')) return;
    const saved = await saveRequest(selectedRequest, false);
    if (!saved) return;
    setSavingRequest(true);
    try {
      const quote = await KioskService.convertRequest(selectedRequest.id);
      showToast({ type: 'success', title: 'Devis créé', message: `${quote.quote_number} est prêt à être finalisé.` });
      navigate(`/quote-cart/${quote.quote_id}`);
    } catch (err) {
      showToast({ type: 'error', title: 'Conversion impossible', message: err instanceof Error ? err.message : 'Erreur inconnue' });
    } finally {
      setSavingRequest(false);
    }
  };

  const beginProfile = (profile?: KioskAdminProfile) => {
    // Spread over the defaults so profiles saved before a setting existed still edit cleanly.
    // A served profile without the field comes from a database not yet migrated: off, not the new-kiosk default.
    setEditingProfile(profile ? { ...EMPTY_PROFILE(profile.company_id), ...profile, only_with_sectors: profile.only_with_sectors === true } : (online ? EMPTY_WEBSITE : EMPTY_PROFILE)(companies[0]?.id || ''));
  };

  const copyLink = async (profile: KioskAdminProfile, install = false) => {
    if (!profile.public_token) return;
    const url = install ? KioskService.installUrl(profile.public_token) : KioskService.publicUrl(profile.public_token);
    try {
      await navigator.clipboard.writeText(url);
      showToast({
        type: 'success', title: install ? 'Lien d’installation copié' : 'Lien copié',
        message: online ? 'Collez-le dans WordPress : Configurateur > Réglages.' : install ? 'Ouvrez-le sur la tablette pour installer le kiosque comme une application.' : 'Collez-le dans le navigateur de la tablette.',
      });
    } catch {
      // Clipboard access is refused outside HTTPS or without permission:
      // show the link so it can still be copied by hand.
      window.prompt(install ? 'Copiez le lien d’installation :' : 'Copiez le lien du kiosque :', url);
    }
  };

  const requiresReconnect = /Reconnectez-vous|Authentication required/i.test(error);
  const reconnect = () => {
    logout();
    navigate('/', { replace: true });
  };

  const sites = [...new Set(profiles.map(profile => profile.website || '').filter(Boolean))].sort();

  if (loading) return <PageState><Loader2 className="h-8 w-8 animate-spin text-primary" /><p>{texts.loading}</p></PageState>;

  if (error && !requests.length && !profiles.length) {
    return <PageState><MonitorSmartphone className="h-10 w-10 text-muted-foreground" /><h1 className="text-xl font-bold">{online ? 'Demandes en ligne indisponibles' : 'Module kiosque indisponible'}</h1><p className="max-w-lg text-center text-muted-foreground">{error}</p><button onClick={requiresReconnect ? reconnect : () => window.location.reload()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{requiresReconnect ? 'Se reconnecter' : 'Réessayer'}</button></PageState>;
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5 p-4 md:p-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <div className="flex items-center gap-3"><div className="rounded-xl bg-primary/10 p-2.5 text-primary">{online ? <Globe className="h-6 w-6" /> : <MonitorSmartphone className="h-6 w-6" />}</div><div><h1 className="text-2xl font-bold tracking-tight">{texts.title}</h1><p className="text-sm text-muted-foreground">{texts.subtitle}</p></div></div>
        </div>
        <button onClick={refreshAll} disabled={refreshing} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border bg-card px-4 text-sm font-medium hover:bg-accent disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Actualiser</button>
      </div>

      <div className="flex w-fit max-w-full flex-wrap rounded-xl border bg-muted/40 p-1">
        <TabButton active={tab === 'requests'} onClick={() => openTab('requests')} icon={<ShoppingCart className="h-4 w-4" />} label={`Demandes (${total})`} />
        <TabButton active={tab === 'settings'} onClick={() => openTab('settings')} icon={online ? <Globe className="h-4 w-4" /> : <Settings2 className="h-4 w-4" />} label={texts.settings} />
        {online && canManageProfiles && <TabButton active={tab === 'configurator'} onClick={() => openTab('configurator')} icon={<LayoutGrid className="h-4 w-4" />} label="Configurateur" />}
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {tab === 'requests' ? (
        <RequestsPanel
          online={online} sites={sites} site={site} onSite={value => { setSite(value); setPage(0); }}
          requests={requests} total={total} page={page} search={search} status={status} loading={refreshing || requestLoading}
          onSearch={setSearch} onStatus={value => { setStatus(value); setPage(0); }} onPage={setPage} onOpen={openRequest}
        />
      ) : tab === 'configurator' ? (
        <KioskConfiguratorPanel companies={companies} onDirtyChange={setConfiguratorDirty} />
      ) : (
        <ProfilesPanel online={online} profiles={profiles} companies={companies} canManage={canManageProfiles} onEdit={beginProfile} onCopy={copyLink} onShowQr={setQrProfile} onRotate={async profile => {
          if (!profile.id || !window.confirm(online ? 'Le site n’enverra plus rien tant que le nouveau lien n’est pas collé dans WordPress. Générer un nouveau lien ?' : 'L’ancien lien cessera immédiatement de fonctionner. Générer un nouveau lien ?')) return;
          try {
            const token = await KioskService.rotateToken(profile.id);
            setProfiles(current => current.map(item => item.id === profile.id ? { ...item, public_token: token } : item));
            showToast({ type: 'success', title: 'Lien renouvelé', message: 'L’ancien lien a été désactivé.' });
          } catch (err) {
            showToast({ type: 'error', title: 'Renouvellement impossible', message: err instanceof Error ? err.message : 'Erreur inconnue' });
          }
        }} />
      )}

      {(selectedRequest || requestLoading) && (
        <RequestEditor
          request={selectedRequest} loading={requestLoading} companies={companies} users={users} isSuperadmin={isSuperadmin} canAssign={canAssignRequests}
          saving={savingRequest} onClose={() => setSelectedRequest(null)} onChange={setSelectedRequest}
          onSave={() => saveRequest()} onConvert={convertRequest}
        />
      )}

      {qrProfile?.public_token && <QrDialog profile={qrProfile} onClose={() => setQrProfile(null)} />}

      {editingProfile && (
        <ProfileEditor
          online={online} profile={editingProfile} companies={companies} users={users} isSuperadmin={isSuperadmin}
          onClose={() => setEditingProfile(null)} onSaved={saved => {
            // A link given to a website, or taken back, moves to the other page.
            if (!!saved.website !== online) setProfiles(current => current.filter(item => item.id !== saved.id));
            else setProfiles(current => {
              const exists = current.some(item => item.id === saved.id);
              return exists ? current.map(item => item.id === saved.id ? saved : item) : [saved, ...current];
            });
            setEditingProfile(null);
            showToast({ type: 'success', title: online ? 'Site enregistré' : 'Kiosque enregistré', message: 'Le lien et ses règles sont prêts.' });
          }}
        />
      )}
    </div>
  );
}

function RequestsPanel({ online, sites, site, onSite, requests, total, page, search, status, loading, onSearch, onStatus, onPage, onOpen }: {
  online: boolean; sites: string[]; site: string; onSite: (value: string) => void;
  requests: KioskRequestSummary[]; total: number; page: number; search: string; status: KioskRequestStatus | 'all'; loading: boolean;
  onSearch: (value: string) => void; onStatus: (value: KioskRequestStatus | 'all') => void; onPage: (page: number) => void; onOpen: (id: string) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / 50));
  const origin = (request: KioskRequestSummary) => (request.planner_author ? `Commercial : ${request.planner_author}` : (online && request.kiosk_profile?.website) || request.kiosk_profile?.name || '—');
  // Phones get one card per request instead of the 7-column table.
  const isMobile = useIsMobile();
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b p-4 lg:flex-row lg:items-center">
        <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={e => onSearch(e.target.value)} placeholder="Numéro, client ou téléphone…" className="h-10 w-full rounded-lg border bg-background pl-10 pr-3 text-sm outline-none focus:ring-2 focus:ring-primary/30" /></div>
        {online && <select value={site} onChange={e => onSite(e.target.value)} aria-label="Origine" className="h-10 rounded-lg border bg-background px-3 text-sm"><option value="">Sites et commerciaux</option><option value="team">Plans des commerciaux</option>{sites.map(value => <option key={value} value={value}>{value}</option>)}</select>}
        <select value={status} onChange={e => onStatus(e.target.value as KioskRequestStatus | 'all')} aria-label="Statut" className="h-10 rounded-lg border bg-background px-3 text-sm"><option value="all">Tous les statuts</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </div>
      {isMobile ? (
        <div className="divide-y">
          {requests.map(request => (
            <button key={request.id} onClick={() => onOpen(request.id)} className="block w-full p-4 text-left active:bg-muted/40">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-primary">{request.request_number}</div>
                  <div className="text-xs text-muted-foreground">{dateTime(request.submitted_at)}</div>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">{online && request.plan_details && <PlanBadge />}<StatusBadge status={request.status} /></div>
              </div>
              <div className="mt-2 text-sm">
                {request.contact_details_pending
                  ? <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">Coordonnées à compléter</span>
                  : <><span className="font-medium">{request.customer_name}</span> <span className="text-muted-foreground">· {request.customer_phone}</span></>}
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                <span className="min-w-0 truncate">{origin(request)} · {request.kiosk_request_items?.[0]?.count || 0} produit(s) · {request.assigned_user?.custom_seller_name || request.assigned_user?.username || 'Non assigné'}</span>
                <span className="shrink-0 text-sm font-semibold text-foreground">{money(request.total_amount)} DH</span>
              </div>
            </button>
          ))}
        </div>
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-3">Demande</th><th className="px-4 py-3">Client</th><th className="px-4 py-3">{online ? 'Origine' : 'Kiosque'}</th><th className="px-4 py-3">Attribution</th><th className="px-4 py-3 text-right">Montant</th><th className="px-4 py-3">Statut</th><th className="px-4 py-3" /></tr></thead>
          <tbody className="divide-y">
            {requests.map(request => (
              <tr key={request.id} className="hover:bg-muted/30">
                <td className="px-4 py-3"><button onClick={() => onOpen(request.id)} className="font-semibold text-primary hover:underline">{request.request_number}</button><div className="mt-1 text-xs text-muted-foreground">{dateTime(request.submitted_at)}</div></td>
                <td className="px-4 py-3">{request.contact_details_pending ? <><span className="inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">Coordonnées à compléter</span><div className="mt-1 text-xs text-muted-foreground">{request.planner_author ? 'À demander au client' : 'Le client les fournira plus tard'}</div></> : <><div className="font-medium">{request.customer_name}</div><div className="text-xs text-muted-foreground">{request.customer_phone}</div></>}</td>
                <td className="px-4 py-3">{origin(request)}<div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">{request.kiosk_request_items?.[0]?.count || 0} produit(s){online && request.plan_details && <PlanBadge />}</div></td>
                <td className="px-4 py-3">{request.assigned_company?.name || '—'}<div className="text-xs text-muted-foreground">{request.assigned_user?.custom_seller_name || request.assigned_user?.username || 'Non assigné'}</div></td>
                <td className="px-4 py-3 text-right font-semibold">{money(request.total_amount)} DH</td>
                <td className="px-4 py-3"><StatusBadge status={request.status} /></td>
                <td className="px-4 py-3 text-right"><button onClick={() => onOpen(request.id)} className="rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent">Ouvrir</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
      {!requests.length && <div className="py-20 text-center text-muted-foreground"><ShoppingCart className="mx-auto mb-3 h-9 w-9 opacity-40" /><p>{loading ? 'Chargement…' : 'Aucune demande trouvée.'}</p></div>}
      <div className="flex items-center justify-between border-t px-4 py-3 text-sm text-muted-foreground"><span>{total} demande(s)</span><div className="flex items-center gap-2"><button disabled={page === 0} onClick={() => onPage(page - 1)} className="rounded-lg border p-2 disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button><span>{page + 1} / {pages}</span><button disabled={page + 1 >= pages} onClick={() => onPage(page + 1)} className="rounded-lg border p-2 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button></div></div>
    </section>
  );
}

function PlanBadge() {
  return <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800"><MapIcon className="h-3 w-3" />Plan</span>;
}

function ProfilesPanel({ online, profiles, companies, canManage, onEdit, onCopy, onShowQr, onRotate }: {
  online: boolean; profiles: KioskAdminProfile[]; companies: KioskCompanyOption[]; canManage: boolean;
  onEdit: (profile?: KioskAdminProfile) => void; onCopy: (profile: KioskAdminProfile, install?: boolean) => void;
  onShowQr: (profile: KioskAdminProfile) => void; onRotate: (profile: KioskAdminProfile) => void;
}) {
  const [deviceProfile, setDeviceProfile] = useState<{ name: string; public_token: string } | null>(null);
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">{online ? 'Sites reliés' : 'Liens kiosque'}</h2><p className="text-sm text-muted-foreground">{online ? 'Un lien par site : copiez-le dans WordPress, Configurateur > Réglages.' : 'Créez un lien distinct par tablette, magasin ou point d’accueil.'}</p></div>{canManage && <button onClick={() => onEdit()} disabled={!companies.length} className="inline-flex h-10 shrink-0 items-center whitespace-nowrap gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Plus className="h-4 w-4" />{online ? 'Nouveau site' : 'Nouveau kiosque'}</button>}</div>
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {profiles.map(profile => (
          <article key={profile.id} className="min-w-0 rounded-xl border bg-card p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3"><div><div className="flex items-center gap-2"><h3 className="font-semibold">{(online && profile.website) || profile.name}</h3><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${profile.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{profile.enabled ? 'Actif' : 'Désactivé'}</span></div><p className="mt-1 text-sm text-muted-foreground">{profile.company?.name || companies.find(c => c.id === profile.company_id)?.name}{online && ` · ${profile.name}`}</p></div>{!online && <div className="h-9 w-9 rounded-lg border-4" style={{ borderColor: isHexColor(profile.accent_color) ? profile.accent_color : DEFAULT_KIOSK_ACCENT }} />}</div>
            <div className="mt-4 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground"><div className="truncate font-mono">{profile.public_token ? KioskService.publicUrl(profile.public_token) : 'Lien en attente'}</div></div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button onClick={() => onCopy(profile)} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"><Clipboard className="h-3.5 w-3.5" />Copier</button>
              {!online && profile.public_token && <a href={KioskService.publicUrl(profile.public_token)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"><ExternalLink className="h-3.5 w-3.5" />Ouvrir</a>}
              {!online && profile.public_token && <button onClick={() => onShowQr(profile)} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"><QrCode className="h-3.5 w-3.5" />QR code</button>}
              {!online && profile.public_token && <button onClick={() => onCopy(profile, true)} title="Copier le lien qui installe le kiosque comme une application sur la tablette" className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"><Download className="h-3.5 w-3.5" />Lien d’installation</button>}
              {!online && profile.public_token && <button onClick={() => setDeviceProfile({ name: profile.name, public_token: profile.public_token as string })} title="Faire de cet appareil la tablette de ce kiosque" className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"><MonitorSmartphone className="h-3.5 w-3.5" />Installer sur cet appareil</button>}
              {canManage && <><button onClick={() => onEdit(profile)} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"><Settings2 className="h-3.5 w-3.5" />Régler</button><button onClick={() => onRotate(profile)} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium text-amber-700 hover:bg-amber-50"><RotateCw className="h-3.5 w-3.5" />Renouveler</button></>}
            </div>
          </article>
        ))}
      </div>
      {!profiles.length && <div className="rounded-xl border-2 border-dashed py-20 text-center text-muted-foreground"><Link2 className="mx-auto mb-3 h-10 w-10 opacity-40" /><p>{online ? 'Aucun site relié.' : 'Aucun kiosque configuré.'}</p></div>}
      {deviceProfile && <KioskDeviceSetupDialog profile={deviceProfile} onClose={() => setDeviceProfile(null)} />}
    </section>
  );
}

function RequestEditor({ request, loading, companies, users, isSuperadmin, canAssign, saving, onClose, onChange, onSave, onConvert }: {
  request: KioskRequestDetail | null; loading: boolean; companies: KioskCompanyOption[]; users: KioskUserOption[]; isSuperadmin: boolean; canAssign: boolean; saving: boolean;
  onClose: () => void; onChange: (request: KioskRequestDetail) => void; onSave: () => void; onConvert: () => void;
}) {
  const { currentUser, isSuperAdmin } = useAuth();
  const canUsePlanner = !!isSuperAdmin || currentUser?.can_use_planner === true;
  const [productSearch, setProductSearch] = useState('');
  const [productResults, setProductResults] = useState<KioskAdminProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const converted = !!request?.quote_id;
  const availableUsers = users.filter(user => !request || user.company_id === request.assigned_company_id || (isSuperadmin && !user.company_id));

  useEffect(() => {
    if (!request || productSearch.trim().length < 2 || converted) { setProductResults([]); return; }
    const timer = setTimeout(() => {
      setSearching(true);
      KioskService.searchProducts(request.assigned_company_id, productSearch.trim())
        .then(setProductResults).catch(() => setProductResults([])).finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [converted, productSearch, request?.assigned_company_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (values: Partial<KioskRequestDetail>) => request && onChange({ ...request, ...values });
  const patchContact = (values: Partial<Pick<KioskRequestDetail, 'customer_name' | 'customer_phone' | 'customer_email'>>) => {
    if (!request) return;
    const next = { ...request, ...values };
    onChange({ ...next, contact_details_pending: !hasCompleteContact(next) });
  };
  const patchItem = (index: number, values: Partial<KioskRequestItem>) => {
    if (!request) return;
    patch({ items: request.items.map((item, i) => i === index ? { ...item, ...values } : item) });
  };
  const addProduct = (product: KioskAdminProduct) => {
    if (!request) return;
    const existing = request.items.findIndex(item => item.product_barcode === product.barcode);
    if (existing >= 0) patchItem(existing, { quantity: Math.min(999, request.items[existing].quantity + 1) });
    else patch({ items: [...request.items, {
      product_barcode: product.barcode, product_name: product.name, product_brand: product.brand,
      product_image: product.image, quantity: 1, unit_price: product.retail_price,
      price_mode: 'retail', subtotal: product.retail_price,
    }] });
    setProductSearch(''); setProductResults([]);
  };

  return (
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/45" onMouseDown={event => { if (event.currentTarget === event.target) onClose(); }}>
      <aside className="flex h-full w-full max-w-4xl flex-col overflow-hidden bg-background shadow-2xl">
        <div className="flex items-center justify-between border-b px-4 py-3 md:px-6"><button onClick={onClose} className="inline-flex items-center gap-2 text-sm font-medium"><ArrowLeft className="h-4 w-4" />Retour</button>{request && <div className="flex items-center gap-2"><StatusBadge status={request.status} /><button onClick={onClose} className="rounded-lg p-2 hover:bg-accent"><X className="h-5 w-5" /></button></div>}</div>
        {loading || !request ? <PageState><Loader2 className="h-7 w-7 animate-spin" /></PageState> : (
          <>
            <div className="flex-1 overflow-y-auto p-4 md:p-6">
              <div className="mb-6 flex flex-col justify-between gap-2 sm:flex-row"><div><h2 className="text-2xl font-bold">{request.request_number}</h2><p className="text-sm text-muted-foreground">{request.planner_author ? `Plan de ${request.planner_author}, créé le` : 'Reçue le'} {dateTime(request.submitted_at)}</p></div>{converted && <div className="rounded-lg bg-green-50 px-3 py-2 text-sm font-semibold text-green-700">Devis déjà créé</div>}</div>

              <fieldset disabled={converted} className="space-y-6 disabled:opacity-75">
                {request.contact_details_pending && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><strong className="block">Coordonnées client à compléter</strong><span className="mt-1 block">La demande peut être modifiée et enregistrée, mais le devis ne pourra être créé qu’après validation du nom, du téléphone et de l’e-mail requis.</span></div>}
                <Section title="Client" icon={<UserRound className="h-4 w-4" />}>
                  <div className="grid gap-4 md:grid-cols-2"><Field label="Nom complet"><input value={request.customer_name} onChange={e => patchContact({ customer_name: e.target.value })} className="field" /></Field><Field label="Téléphone"><input value={request.customer_phone} onChange={e => patchContact({ customer_phone: e.target.value })} className="field" /></Field><Field label={`E-mail${request.kiosk_profile?.require_email ? ' (obligatoire)' : ''}`}><input value={request.customer_email || ''} onChange={e => patchContact({ customer_email: e.target.value })} className="field" /></Field><Field label="Statut"><select value={request.status} onChange={e => patch({ status: e.target.value as KioskRequestStatus })} className="field">{Object.entries(STATUS_LABELS).filter(([value]) => value !== 'converted').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field></div>
                  <Field label="Note du client"><textarea rows={2} value={request.customer_note || ''} onChange={e => patch({ customer_note: e.target.value })} className="field py-2" /></Field>
                </Section>

                <Section title="Attribution" icon={<Check className="h-4 w-4" />}>
                  <div className="grid gap-4 md:grid-cols-2"><Field label="Société responsable"><select disabled={!isSuperadmin} value={request.assigned_company_id} onChange={e => patch({ assigned_company_id: e.target.value, assigned_user_id: null })} className="field">{companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}</select></Field><Field label="Commercial / responsable"><select disabled={!canAssign} value={request.assigned_user_id || ''} onChange={e => patch({ assigned_user_id: e.target.value || null })} className="field"><option value="">Non assigné</option>{availableUsers.map(user => <option key={user.id} value={user.id}>{userLabel(user)}</option>)}</select></Field></div>
                  <Field label="Notes internes"><textarea rows={3} value={request.internal_notes || ''} onChange={e => patch({ internal_notes: e.target.value })} className="field py-2" placeholder="Instructions de suivi, disponibilité, remise…" /></Field>
                </Section>

                {request.plan_details && <Section title="Plan du client" icon={<MapIcon className="h-4 w-4" />}><KioskRequestPlan plan={request.plan_details} items={request.items} custom={request.custom_items || []} requestId={canUsePlanner ? request.id : undefined} /></Section>}

                <Section title={`Produits (${request.items.length + (request.custom_items?.length || 0)})`} icon={<ShoppingCart className="h-4 w-4" />}>
                  <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={productSearch} onChange={e => setProductSearch(e.target.value)} placeholder="Ajouter par nom, marque ou référence…" className="field pl-10" />{searching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin" />}</div>
                  {productResults.length > 0 && <div className="max-h-64 overflow-y-auto rounded-lg border">{productResults.map(product => <button key={product.barcode} type="button" onClick={() => addProduct(product)} className="flex w-full items-center gap-3 border-b p-3 text-left last:border-0 hover:bg-accent"><ProductImage image={product.image} name={product.name} size="sm" /><div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{product.brand} · {product.barcode}</div></div><Plus className="h-4 w-4" /></button>)}</div>}
                  <div className="space-y-3">{request.items.map((item, index) => <div key={item.product_barcode} className="grid items-center gap-3 rounded-xl border p-3 md:grid-cols-[56px_minmax(0,1fr)_90px_130px_40px]"><ProductImage image={item.product_image} name={item.product_name} /><div className="min-w-0"><div className="font-medium leading-tight">{item.product_name}</div><div className="mt-1 text-xs text-muted-foreground">{item.product_brand} · {item.product_barcode}</div></div><Field label="Qté" compact><input type="number" min={1} max={999} value={item.quantity} onChange={e => patchItem(index, { quantity: Math.max(1, Math.min(999, Number(e.target.value) || 1)) })} className="field" /></Field><Field label="Prix unitaire" compact><div className="relative"><input type="number" min={0} step="0.01" value={item.unit_price} onChange={e => patchItem(index, { unit_price: Math.max(0, Number(e.target.value) || 0) })} className="field pr-9" /><span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">DH</span></div></Field><button type="button" onClick={() => patch({ items: request.items.filter((_, i) => i !== index) })} className="mt-5 rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></div>)}</div>
                  {!!request.custom_items?.length && <KioskCustomItems items={request.custom_items} onChange={custom_items => patch({ custom_items })} />}
                  <div className="flex justify-end border-t pt-4 text-lg font-bold">Total : {money(request.items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0) + (request.custom_items || []).reduce((sum, item) => sum + item.quantity * (item.unit_price || 0), 0))} DH</div>
                </Section>
              </fieldset>

              {request.events.length > 0 && (
                <div className="mt-6"><Section title="Historique" icon={<History className="h-4 w-4" />}>
                  <ol className="space-y-3 border-s ps-4">
                    {request.events.map(event => <RequestEventRow key={event.id} event={event} users={users} companies={companies} />)}
                  </ol>
                </Section></div>
              )}
            </div>
            <div className="flex flex-col-reverse gap-3 border-t bg-card p-4 sm:flex-row sm:justify-end md:px-6">
              <button onClick={onClose} className="h-11 rounded-lg border px-5 text-sm font-medium">Fermer</button>
              {!converted && <><button onClick={onSave} disabled={saving} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border px-5 text-sm font-semibold disabled:opacity-50"><Save className="h-4 w-4" />Enregistrer</button><button onClick={onConvert} disabled={saving || request.status === 'rejected' || !request.items.length || request.contact_details_pending} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />}Créer le devis</button></>}
              {converted && <button onClick={() => window.location.assign(`/quote-cart/${request.quote_id}`)} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground"><ExternalLink className="h-4 w-4" />Ouvrir le devis</button>}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function ProfileEditor({ online, profile: initial, companies, users, isSuperadmin, onClose, onSaved }: {
  online: boolean; profile: KioskAdminProfile; companies: KioskCompanyOption[]; users: KioskUserOption[]; isSuperadmin: boolean;
  onClose: () => void; onSaved: (profile: KioskAdminProfile) => void;
}) {
  const [profile, setProfile] = useState(initial);
  const [brands, setBrands] = useState<string[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [error, setError] = useState('');
  const logoInput = useRef<HTMLInputElement>(null);
  // Products without a photo in this kiosk's catalogue; null = not known
  // (loading, or kiosk function / database not updated yet).
  const [missingPhotos, setMissingPhotos] = useState<number | null>(null);
  const patch = (values: Partial<KioskAdminProfile>) => setProfile(current => ({ ...current, ...values }));
  const profileUsers = users.filter(user => user.company_id === profile.company_id || (isSuperadmin && !user.company_id));
  const accentInvalid = !!profile.accent_color && !isHexColor(profile.accent_color);
  const reviewUrl = profile.google_review_url?.trim() || '';
  const reviewUrlInvalid = !!reviewUrl && (!isHttpsUrl(reviewUrl) || reviewUrl.length > REVIEW_URL_MAX);
  const previewAccent = isHexColor(profile.accent_color) ? profile.accent_color : DEFAULT_KIOSK_ACCENT;

  useEffect(() => {
    if (!profile.company_id) return;
    setLoadingOptions(true);
    KioskService.companyOptions(profile.company_id)
      .then(data => setBrands(data.brands))
      .catch(err => setError(err instanceof Error ? err.message : 'Options indisponibles'))
      .finally(() => setLoadingOptions(false));
  }, [profile.company_id]);

  // Recount when the catalogue rules change (brands, out-of-stock), so the
  // figure matches the form before it is saved.
  const brandsKey = profile.visible_brands.join('\n');
  useEffect(() => {
    if (!profile.company_id) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      KioskService.missingImageCount(profile.company_id, profile.visible_brands, profile.show_out_of_stock, profile.only_with_sectors === true)
        .then(count => { if (!cancelled) setMissingPhotos(count); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [profile.company_id, brandsKey, profile.show_out_of_stock, profile.only_with_sectors]); // eslint-disable-line react-hooks/exhaustive-deps

  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    setUploadingLogo(true); setError('');
    try { patch({ logo_url: await KioskService.uploadLogo(profile.company_id, file) }); }
    catch (err) { setError(err instanceof Error ? err.message : 'Import du logo impossible'); }
    finally {
      setUploadingLogo(false);
      if (logoInput.current) logoInput.current.value = '';
    }
  };
  const toggleLanguage = (value: KioskLanguage) => {
    const current = profile.customer_languages;
    patch({ customer_languages: current.includes(value) ? current.filter(item => item !== value) : [...current, value] });
  };
  const changeDefaultLanguage = (value: KioskLanguage) => {
    patch({ language: value, customer_languages: profile.customer_languages.includes(value) ? profile.customer_languages : [...profile.customer_languages, value] });
  };

  const toggleBrand = (value: string) => {
    const current = profile.visible_brands;
    patch({ visible_brands: current.includes(value) ? current.filter(item => item !== value) : [...current, value] });
  };
  const save = async () => {
    if (!profile.company_id || !profile.name.trim()) { setError('La société et le nom sont obligatoires.'); return; }
    if (online && !profile.id && !profile.website?.trim()) { setError('Indiquez l’adresse du site, par exemple cuisimat-groupe.ma.'); return; }
    if (accentInvalid) { setError('La couleur principale doit être au format #RRGGBB, par exemple #2563eb.'); return; }
    if (reviewUrlInvalid) { setError(`Le lien d’avis Google doit commencer par https:// (${REVIEW_URL_MAX} caractères maximum).`); return; }
    const slideWithoutMedia = profile.showcase_slides.find(slide => !slide.media_url.trim());
    if (slideWithoutMedia) { setError(`Ajoutez une image ou une vidéo à la diapositive « ${slideWithoutMedia.title || 'sans titre'} », ou supprimez-la.`); return; }
    // The server only keeps https media (the kiosk is served over https).
    const slideWithBadMedia = profile.showcase_slides.find(slide => !isHttpsUrl(slide.media_url.trim()));
    if (slideWithBadMedia) { setError(`L’adresse de la diapositive « ${slideWithBadMedia.title || 'sans titre'} » doit commencer par https://, ou importez le fichier.`); return; }
    setSaving(true); setError('');
    try { onSaved(await KioskService.saveProfile(profile)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Enregistrement impossible'); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-0 sm:p-5" onMouseDown={event => { if (event.currentTarget === event.target) onClose(); }}>
      <div className="flex h-full w-full max-w-4xl flex-col overflow-hidden bg-background shadow-2xl sm:h-[92vh] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b px-5 py-4"><div><h2 className="text-xl font-bold">{online ? (profile.id ? 'Réglages du site' : 'Nouveau site') : profile.id ? 'Réglages du kiosque' : 'Nouveau kiosque'}</h2><p className="text-sm text-muted-foreground">{online ? 'Qui reçoit les demandes de ce site, et avec quels produits.' : 'Le kiosque utilise la liste complète des produits Stocky.'}</p></div><button onClick={onClose} className="rounded-lg p-2 hover:bg-accent"><X className="h-5 w-5" /></button></div>
        <div className="flex-1 space-y-6 overflow-y-auto p-5 md:p-6">
          {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
          {online ? (
            <Section title="Site" icon={<Globe className="h-4 w-4" />}>
              <div className="grid gap-4 md:grid-cols-2">
                <WebsiteField value={profile.website || ''} hint="Vide : le lien repasse dans « Demandes kiosque »." onChange={website => patch({ website })} />
                <Field label="Nom interne"><input value={profile.name} maxLength={100} onChange={e => patch({ name: e.target.value })} className="field" placeholder="Configurateur du site" /></Field>
                <Field label="Société"><select disabled={!isSuperadmin || !!profile.id} value={profile.company_id} onChange={e => patch({ company_id: e.target.value, default_assignee_id: null, visible_brands: [] })} className="field">{companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}</select></Field>
                <Field label="Assignation par défaut"><select value={profile.default_assignee_id || ''} onChange={e => patch({ default_assignee_id: e.target.value || null })} className="field"><option value="">File non assignée</option>{profileUsers.map(user => <option key={user.id} value={user.id}>{userLabel(user)}</option>)}</select></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Toggle label="Lien actif" description="Le site peut lire la liste des produits et envoyer des demandes." checked={profile.enabled} onChange={enabled => patch({ enabled })} />
                <Toggle label="E-mail obligatoire" description="Le client doit fournir une adresse e-mail." checked={profile.require_email} onChange={require_email => patch({ require_email })} />
                <Toggle label="Inclure les ruptures" description="Autorise les produits sans stock actuel." checked={profile.show_out_of_stock} onChange={show_out_of_stock => patch({ show_out_of_stock })} />
                <Toggle label="Seulement les produits avec un secteur" description="Masque sur le site les produits sans secteur d’activité." checked={profile.only_with_sectors === true} onChange={only_with_sectors => patch({ only_with_sectors })} />
              </div>
              {profile.planner !== undefined && <PlannerSettingsFields value={profile.planner} onChange={planner => patch({ planner })} />}
            </Section>
          ) : (
          <>
          <Section title="Identité & accueil" icon={<MonitorSmartphone className="h-4 w-4" />}>
            <div className="grid gap-4 md:grid-cols-2"><Field label="Société"><select disabled={!isSuperadmin || !!profile.id} value={profile.company_id} onChange={e => patch({ company_id: e.target.value, default_assignee_id: null, visible_family_ids: [], visible_brands: [] })} className="field">{companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}</select></Field><Field label="Nom interne"><input value={profile.name} onChange={e => patch({ name: e.target.value })} className="field" /></Field><Field label="Titre d’accueil"><input value={profile.greeting_title} onChange={e => patch({ greeting_title: e.target.value })} className="field" /></Field><Field label="Langue par défaut"><select value={profile.language} onChange={e => changeDefaultLanguage(e.target.value as KioskLanguage)} className="field">{LANGUAGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field><div className="md:col-span-2"><span className="mb-1.5 block text-sm font-medium text-muted-foreground">Langues proposées au client</span><div className="flex flex-wrap gap-2">{LANGUAGE_OPTIONS.map(option => <label key={option.value} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${profile.customer_languages.includes(option.value) ? 'border-primary bg-primary/5' : ''}`}><input type="checkbox" checked={profile.customer_languages.includes(option.value)} disabled={option.value === profile.language} onChange={() => toggleLanguage(option.value)} className="h-4 w-4" />{option.label}{option.value === profile.language && <span className="text-xs text-muted-foreground">(par défaut)</span>}</label>)}</div><span className="mt-1 block text-xs text-muted-foreground">Avec plus d’une langue, le client peut changer de langue depuis l’écran d’accueil.</span></div><Field label="Logo (facultatif)"><div className="flex gap-2">{profile.logo_url && <img src={profile.logo_url} alt="" className="h-10 w-16 shrink-0 rounded-lg border bg-white object-contain p-1" />}<input value={profile.logo_url || ''} onChange={e => patch({ logo_url: e.target.value || null })} className="field" placeholder="https://… ou importez un fichier" /><button type="button" onClick={() => logoInput.current?.click()} disabled={uploadingLogo || !profile.company_id} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-accent disabled:opacity-50">{uploadingLogo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Importer</button><input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={e => uploadLogo(e.target.files?.[0])} /></div></Field><Field label="Couleur principale"><div className="flex gap-2"><input type="color" value={previewAccent} onChange={e => patch({ accent_color: e.target.value })} className="h-10 w-14 rounded-lg border bg-background p-1" /><input value={profile.accent_color || ''} onChange={e => patch({ accent_color: e.target.value.trim() || null })} placeholder={DEFAULT_KIOSK_ACCENT} aria-invalid={accentInvalid} className={`field ${accentInvalid ? 'border-red-400 focus:ring-red-300' : ''}`} /><span className="inline-flex h-10 shrink-0 items-center rounded-lg px-3 text-sm font-semibold" style={{ backgroundColor: previewAccent, color: readableTextOn(previewAccent) }}>Aperçu</span></div>{accentInvalid && <span className="mt-1 block text-xs text-red-600">Format attendu : #RRGGBB (ex. #2563eb).</span>}</Field></div>
            <Field label="Message d’accueil"><textarea rows={3} value={profile.greeting_message} onChange={e => patch({ greeting_message: e.target.value })} className="field py-2" /></Field>
            {profile.website !== undefined && <WebsiteField value={profile.website || ''} hint="Laissez vide pour une tablette. Un lien relié à un site passe dans « Demandes en ligne »." onChange={website => patch({ website })} />}
          </Section>

          <Section title="Parcours client" icon={<ShoppingCart className="h-4 w-4" />}>
            <div className="grid gap-3 sm:grid-cols-2"><Toggle label="Kiosque actif" description="Le lien accepte les visites et les demandes." checked={profile.enabled} onChange={enabled => patch({ enabled })} /><Toggle label="Afficher les prix" description="Masque entièrement les montants si désactivé." checked={profile.show_prices} onChange={show_prices => patch({ show_prices })} /><Toggle label="E-mail obligatoire" description="Le client doit fournir une adresse e-mail." checked={profile.require_email} onChange={require_email => patch({ require_email })} /><Toggle label="Afficher la disponibilité" description="Indique disponible ou sur demande." checked={profile.show_availability} onChange={show_availability => patch({ show_availability })} /><Toggle label="Inclure les ruptures" description="Autorise les produits sans stock actuel." checked={profile.show_out_of_stock} onChange={show_out_of_stock => patch({ show_out_of_stock })} /><Toggle label="Seulement les produits avec un secteur" description="Masque les produits sans secteur d’activité (liste, recherche, sélection, marques)." checked={profile.only_with_sectors === true} onChange={only_with_sectors => patch({ only_with_sectors })} /><PhotoRuleToggle checked={profile.only_with_images === true} missing={missingPhotos} onChange={only_with_images => patch({ only_with_images })} /><Toggle label="Coordonnées plus tard" description="Le client peut envoyer sans nom ni téléphone ; un conseiller complète ensuite." checked={profile.allow_deferred_contact} onChange={allow_deferred_contact => patch({ allow_deferred_contact })} /></div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"><Field label="Tarif affiché"><select disabled={!profile.show_prices} value={profile.price_mode} onChange={e => patch({ price_mode: e.target.value as KioskAdminProfile['price_mode'] })} className="field"><option value="retail">Prix de vente</option><option value="reseller">Prix revendeur</option></select></Field><Field label="Effacement automatique"><select value={profile.inactivity_timeout_seconds} onChange={e => patch({ inactivity_timeout_seconds: Number(e.target.value) })} className="field"><option value={60}>1 minute</option><option value={120}>2 minutes</option><option value={180}>3 minutes</option><option value={300}>5 minutes</option><option value={600}>10 minutes</option><option value={900}>15 minutes</option></select></Field><Field label="Écran « Demande envoyée »"><select value={profile.success_screen_seconds} onChange={e => patch({ success_screen_seconds: Number(e.target.value) })} className="field"><option value={10}>10 secondes</option><option value={20}>20 secondes</option><option value={30}>30 secondes</option><option value={60}>1 minute</option><option value={120}>2 minutes</option></select></Field><Field label="Produits par ligne (tablette)"><select value={profile.grid_columns} onChange={e => patch({ grid_columns: Number(e.target.value) })} className="field"><option value={0}>Automatique</option><option value={2}>2 — très grandes cartes</option><option value={3}>3 — grandes cartes</option><option value={4}>4</option><option value={5}>5</option><option value={6}>6 — cartes compactes</option></select></Field><Field label="Assignation par défaut"><select value={profile.default_assignee_id || ''} onChange={e => patch({ default_assignee_id: e.target.value || null })} className="field"><option value="">File non assignée</option>{profileUsers.map(user => <option key={user.id} value={user.id}>{userLabel(user)}</option>)}</select></Field></div>
          </Section>

          <Section title="Vitrine & avis Google" icon={<Sparkles className="h-4 w-4" />}>
            <p className="text-sm text-muted-foreground">Quand personne n’utilise le kiosque, la vitrine présente vos produits et services en plein écran (vidéos, photos, textes animés). Un simple toucher ouvre le catalogue pour créer une demande de devis.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Toggle label="Activer la vitrine" description="Démarre à l’ouverture du kiosque puis après chaque période d’inactivité sur l’accueil." checked={profile.showcase_enabled} onChange={showcase_enabled => patch({ showcase_enabled })} />
              <Toggle label="Présentation Cuisimat Groupe" description="Showroom en vidéo, équipements, mobilier, réalisations et chiffres clés, intégrés à l’application." checked={profile.showcase_builtin} onChange={showcase_builtin => patch({ showcase_builtin })} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Démarrer la vitrine après"><select value={profile.showcase_idle_seconds} onChange={e => patch({ showcase_idle_seconds: Number(e.target.value) })} className="field"><option value={20}>20 secondes d’inactivité</option><option value={30}>30 secondes d’inactivité</option><option value={45}>45 secondes d’inactivité</option><option value={60}>1 minute d’inactivité</option><option value={120}>2 minutes d’inactivité</option><option value={300}>5 minutes d’inactivité</option></select></Field>
              <Field label="Durée de chaque diapositive"><select value={profile.showcase_slide_seconds} onChange={e => patch({ showcase_slide_seconds: Number(e.target.value) })} className="field"><option value={6}>6 secondes</option><option value={8}>8 secondes</option><option value={10}>10 secondes</option><option value={12}>12 secondes</option><option value={15}>15 secondes</option></select></Field>
            </div>
            {profile.company_id && <ShowcaseSlidesEditor companyId={profile.company_id} slides={profile.showcase_slides} onChange={change => setProfile(current => ({ ...current, showcase_slides: change(current.showcase_slides) }))} onError={setError} />}
            <ReviewLinkField value={profile.google_review_url || ''} invalid={reviewUrlInvalid} onChange={google_review_url => patch({ google_review_url: google_review_url || null })} />
          </Section>

          <Section title="Produits visibles" icon={<Search className="h-4 w-4" />}>
            <p className="text-sm text-muted-foreground">Tous les produits Stocky sont inclus. Laissez la liste des marques vide pour toutes les afficher. Les types kiosque (ustensiles, mobilier, équipement) se définissent depuis la liste ou la fiche produit.</p>
            {loadingOptions ? <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Chargement des marques…</div> : <ChoiceList title="Marques" values={brands.map(value => ({ value, label: value }))} selected={profile.visible_brands} onToggle={toggleBrand} />}
            {profile.company_id && <FeaturedPicker companyId={profile.company_id} barcodes={profile.featured_barcodes} onlyWithImages={profile.only_with_images === true} onlyWithSectors={profile.only_with_sectors === true} onChange={featured_barcodes => patch({ featured_barcodes })} />}
          </Section>
          </>
          )}
        </div>
        <div className="flex justify-end gap-3 border-t bg-card p-4 md:px-6"><button onClick={onClose} className="h-10 rounded-lg border px-5 text-sm font-medium">Annuler</button><button onClick={save} disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Enregistrer</button></div>
      </div>
    </div>
  );
}

/** The website's kitchen planner; off = the website keeps the settings made in WordPress. */
function PlannerSettingsFields({ value, onChange }: { value: KioskPlannerSettings | null; onChange: (value: KioskPlannerSettings | null) => void }) {
  const patch = (values: Partial<KioskPlannerSettings>) => value && onChange({ ...value, ...values });
  return (
    <div className="space-y-3">
      <Toggle label="Régler le planificateur de cuisine ici" description="Désactivé : le site garde les réglages faits dans WordPress." checked={!!value} onChange={on => onChange(on ? { open: true, doc: true, wa: '', max: 5 } : null)} />
      {value && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <Toggle label="Accepter les demandes" description="Le client peut envoyer son plan depuis le site." checked={value.open} onChange={open => patch({ open })} />
          <Toggle label="Envoyer le plan au client par e-mail" description="Désactivé : le client reçoit un code et vous écrit sur WhatsApp." checked={value.doc} onChange={doc => patch({ doc })} />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Numéro WhatsApp"><input value={value.wa} maxLength={30} inputMode="tel" onChange={e => patch({ wa: e.target.value })} className="field" placeholder="Vide : le téléphone du site" /></Field>
          <Field label="Plans par adresse e-mail (0 = sans limite)"><input type="number" min={0} max={999} value={value.max} onChange={e => patch({ max: Math.max(0, Math.min(999, Math.floor(Number(e.target.value)) || 0)) })} className="field" /></Field>
        </div>
      </>}
    </div>
  );
}

function WebsiteField({ value, hint, onChange }: { value: string; hint: string; onChange: (value: string) => void }) {
  return <Field label="Site web"><input value={value} maxLength={300} onChange={e => onChange(e.target.value)} className="field" placeholder="cuisimat-groupe.ma" autoCapitalize="none" /><span className="mt-1 block text-xs text-muted-foreground">{hint}</span></Field>;
}

/** "Only products with a photo" switch, with how many products it hides (or would hide). */
function PhotoRuleToggle({ checked, missing, onChange }: { checked: boolean; missing: number | null; onChange: (value: boolean) => void }) {
  return (
    <div className="rounded-lg border p-3">
      <label className="flex cursor-pointer items-start justify-between gap-3">
        <span><span className="block text-sm font-medium">N’afficher que les produits avec photo</span><span className="mt-0.5 block text-xs text-muted-foreground">Les produits sans photo sont masqués du kiosque jusqu’à ce qu’ils en aient une.</span></span>
        <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-1 h-4 w-4" />
      </label>
      {missing !== null && (
        <p data-testid="kiosk-missing-photos" className={`mt-2 flex flex-wrap items-center gap-x-2 text-xs ${checked && missing > 0 ? 'font-medium text-amber-700' : 'text-muted-foreground'}`}>
          <span>{missingPhotosLabel(missing, checked)}</span>
          {/* The image finder lists products without a photo by default. */}
          {missing > 0 && <Link to="/photos/finder" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline"><ExternalLink className="h-3 w-3" />Ajouter des photos</Link>}
        </p>
      )}
    </div>
  );
}

function FeaturedPicker({ companyId, barcodes, onlyWithImages, onlyWithSectors, onChange }: { companyId: string; barcodes: string[]; onlyWithImages: boolean; onlyWithSectors: boolean; onChange: (barcodes: string[]) => void }) {
  const [details, setDetails] = useState<Record<string, FeaturedProduct>>({});
  const [loadingDetails, setLoadingDetails] = useState(barcodes.length > 0);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<KioskAdminProduct[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!barcodes.length) return;
    KioskService.featuredProducts(barcodes)
      .then(products => setDetails(current => ({ ...current, ...Object.fromEntries(products.map(product => [product.barcode, product])) })))
      .catch(() => undefined)
      .finally(() => setLoadingDetails(false));
    // Only the saved list needs looking up; products added here come with their details.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (search.trim().length < 2) { setResults([]); return; }
    const timer = setTimeout(() => {
      setSearching(true);
      KioskService.searchProducts(companyId, search.trim())
        .then(setResults).catch(() => setResults([])).finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [companyId, search]);

  // Featured products the photo rule hides, so staff see why they are missing on the tablet.
  const hiddenFeatured = onlyWithImages ? barcodes.filter(barcode => details[barcode] && !kioskHasImage(details[barcode].image)).length : 0;

  const noSectorFeatured = onlyWithSectors ? barcodes.filter(barcode => lacksSector(details[barcode])).length : 0;

  const add = (product: KioskAdminProduct) => {
    if (barcodes.includes(product.barcode) || barcodes.length >= FEATURED_LIMIT) return;
    setDetails(current => ({ ...current, [product.barcode]: product }));
    onChange([...barcodes, product.barcode]);
  };
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= barcodes.length) return;
    const next = [...barcodes];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between"><h4 className="flex items-center gap-1.5 text-sm font-semibold"><Star className="h-4 w-4" />Produits mis en avant</h4><span className="text-xs text-muted-foreground">{barcodes.length} / {FEATURED_LIMIT}</span></div>
      <p className="mb-3 text-xs text-muted-foreground">Affichés en tête du catalogue dans cet ordre, avec un badge et le filtre « Sélection ».</p>
      {hiddenFeatured > 0 && <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">{hiddenFeatured === 1 ? '1 produit mis en avant n’a pas de photo : il n’apparaît pas sur le kiosque.' : `${hiddenFeatured} produits mis en avant n’ont pas de photo : ils n’apparaissent pas sur le kiosque.`}</p>}
      {noSectorFeatured > 0 && <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">{noSectorFeatured === 1 ? '1 produit mis en avant n’a pas de secteur : il n’apparaît pas sur le kiosque.' : `${noSectorFeatured} produits mis en avant n’ont pas de secteur : ils n’apparaissent pas sur le kiosque.`}</p>}
      <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={e => setSearch(e.target.value)} disabled={barcodes.length >= FEATURED_LIMIT} placeholder={barcodes.length >= FEATURED_LIMIT ? 'Limite atteinte' : 'Ajouter par nom, marque ou référence…'} className="field pl-10" />{searching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin" />}</div>
      {results.length > 0 && <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border">{results.map(product => { const added = barcodes.includes(product.barcode); return <button key={product.barcode} type="button" disabled={added} onClick={() => add(product)} className="flex w-full items-center gap-3 border-b p-2.5 text-left last:border-0 hover:bg-accent disabled:opacity-50"><ProductImage image={product.image} name={product.name} size="sm" /><div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{product.brand} · {product.barcode}{onlyWithImages && !kioskHasImage(product.image) && <span className="font-medium text-amber-700"> · sans photo, masqué sur le kiosque</span>}</div></div>{added ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}</button>; })}</div>}
      <ol className="mt-3 space-y-2">
        {barcodes.map((barcode, index) => {
          const product = details[barcode];
          return <li key={barcode} className="flex items-center gap-3 rounded-lg border p-2"><span className="w-5 text-center text-xs font-semibold text-muted-foreground">{index + 1}</span><ProductImage image={product?.image || null} name={product?.name || barcode} size="sm" /><div className="min-w-0 flex-1">{product ? <><div className="truncate text-sm font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{product.brand} · {barcode}</div>{onlyWithImages && !kioskHasImage(product.image) && <div className="text-xs font-medium text-amber-700">Sans photo : masqué sur le kiosque</div>}{onlyWithSectors && lacksSector(product) && <div className="text-xs font-medium text-amber-700">Sans secteur : masqué sur le kiosque</div>}</> : <><div className="font-mono text-sm">{barcode}</div><div className="text-xs text-muted-foreground">{loadingDetails ? 'Chargement…' : 'Produit introuvable — il ne sera pas affiché'}</div></>}</div><button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Monter" className="rounded-md p-1.5 hover:bg-accent disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button><button type="button" onClick={() => move(index, 1)} disabled={index === barcodes.length - 1} aria-label="Descendre" className="rounded-md p-1.5 hover:bg-accent disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button><button type="button" onClick={() => onChange(barcodes.filter(item => item !== barcode))} aria-label="Retirer" className="rounded-md p-1.5 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></li>;
        })}
      </ol>
      {!barcodes.length && <p className="mt-3 rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">Aucun produit mis en avant.</p>}
    </div>
  );
}

function QrDialog({ profile, onClose }: { profile: KioskAdminProfile; onClose: () => void }) {
  const [install, setInstall] = useState(true);
  const url = install ? KioskService.installUrl(profile.public_token || '') : KioskService.publicUrl(profile.public_token || '');
  const [dataUrl, setDataUrl] = useState('');
  useEffect(() => {
    QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: 'M' }).then(setDataUrl).catch(() => setDataUrl(''));
  }, [url]);
  const fileName = `qr-kiosque${install ? '-installation' : ''}-${profile.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'stocky'}.png`;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" onMouseDown={event => { if (event.currentTarget === event.target) onClose(); }}>
      <div className="w-full max-w-sm rounded-2xl bg-background p-5 text-center shadow-2xl">
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold">{profile.name}</h2><button onClick={onClose} aria-label="Fermer" className="rounded-lg p-2 hover:bg-accent"><X className="h-5 w-5" /></button></div>
        <div role="group" aria-label="Type de lien" className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-sm font-medium">
          <button onClick={() => setInstall(true)} aria-pressed={install} className={`rounded-md py-1.5 ${install ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}>Installer l’app</button>
          <button onClick={() => setInstall(false)} aria-pressed={!install} className={`rounded-md py-1.5 ${!install ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}>Ouvrir le kiosque</button>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{install ? 'Scannez avec la tablette pour installer le kiosque en application plein écran.' : 'Scannez avec la tablette pour ouvrir le kiosque dans le navigateur.'}</p>
        <div className="mx-auto mt-4 flex aspect-square w-64 items-center justify-center rounded-xl border bg-white p-2">{dataUrl ? <img src={dataUrl} alt={`QR code du kiosque ${profile.name}`} className="h-full w-full" /> : <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />}</div>
        <p className="mt-3 break-all font-mono text-[11px] text-muted-foreground">{url}</p>
        {dataUrl && <a href={dataUrl} download={fileName} className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"><Download className="h-4 w-4" />Télécharger le PNG</a>}
      </div>
    </div>
  );
}

function RequestEventRow({ event, users, companies }: { event: KioskRequestDetail['events'][number]; users: KioskUserOption[]; companies: KioskCompanyOption[] }) {
  const details = event.details || {};
  const parts: string[] = [];
  const status = typeof details.status === 'string' ? details.status as KioskRequestStatus : null;
  if (event.event_type === 'updated' && status && STATUS_LABELS[status]) parts.push(`Statut : ${STATUS_LABELS[status]}`);
  if (event.event_type === 'updated' && typeof details.assigned_user_id === 'string') parts.push(`Assignée à ${userLabel(users.find(user => user.id === details.assigned_user_id))}`);
  if (event.event_type === 'updated' && typeof details.assigned_company_id === 'string' && companies.length > 1) {
    const company = companies.find(item => item.id === details.assigned_company_id);
    if (company) parts.push(company.name);
  }
  if (event.event_type === 'converted' && typeof details.quote_number === 'string') parts.push(details.quote_number);
  if (typeof details.saved_at === 'string') parts.push(`Saisie sans internet le ${dateTime(details.saved_at)}`);
  if (details.contact_details_pending === true) parts.push('Coordonnées à compléter');
  return <li className="relative"><span className="absolute -start-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-primary" /><div className="text-sm font-medium">{EVENT_LABELS[event.event_type] || event.event_type}</div><div className="text-xs text-muted-foreground">{dateTime(event.created_at)}{event.actor_name ? ` · ${event.actor_name}` : ''}</div>{parts.length > 0 && <div className="mt-0.5 text-xs text-muted-foreground">{parts.join(' · ')}</div>}</li>;
}

function ProductImage({ image, name, size = 'md' }: { image: string | null; name: string; size?: 'sm' | 'md' }) {
  return <div className={`${size === 'sm' ? 'h-10 w-10' : 'h-14 w-14'} shrink-0 overflow-hidden rounded-lg border bg-white`}><ProductImg image={image} alt={name} className="h-full w-full object-contain p-1" fallback={<div className="flex h-full w-full items-center justify-center"><ImageOff className="h-4 w-4 text-muted-foreground/50" /></div>} /></div>;
}

function ShowcaseSlidesEditor({ companyId, slides, onChange, onError }: {
  companyId: string; slides: KioskShowcaseSlide[];
  /** Changes apply to the latest slides, so an upload finishing late keeps edits made meanwhile. */
  onChange: (change: (slides: KioskShowcaseSlide[]) => KioskShowcaseSlide[]) => void;
  onError: (message: string) => void;
}) {
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);
  const update = (id: string, values: Partial<KioskShowcaseSlide>) => onChange(current => current.map(slide => slide.id === id ? { ...slide, ...values } : slide));
  const move = (id: string, delta: number) => onChange(current => {
    const position = current.findIndex(slide => slide.id === id);
    if (position < 0) return current;
    const next = [...current];
    const [slide] = next.splice(position, 1);
    next.splice(Math.max(0, Math.min(next.length, position + delta)), 0, slide);
    return next;
  });
  const add = () => onChange(current => current.length >= SHOWCASE_SLIDE_LIMIT ? current
    : [...current, { id: crypto.randomUUID().slice(0, 12), media_url: '', media_type: 'image', kicker: '', title: '', text: '' }]);
  const pick = (id: string) => { target.current = id; fileInput.current?.click(); };
  const upload = async (file: File | undefined) => {
    const id = target.current;
    if (!file || !id) return;
    setUploadingId(id); onError('');
    try {
      const media = await KioskService.uploadShowcaseMedia(companyId, file);
      update(id, { media_url: media.url, media_type: media.type });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Import impossible');
    } finally {
      setUploadingId(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <div><h4 className="text-sm font-semibold">Diapositives personnalisées</h4><p className="text-xs text-muted-foreground">Ajoutées après la présentation intégrée : promotions, nouveautés, événements… Vidéo MP4 courte et sans son de préférence.</p></div>
        <button type="button" onClick={add} disabled={slides.length >= SHOWCASE_SLIDE_LIMIT} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-accent disabled:opacity-50"><Plus className="h-4 w-4" />Ajouter</button>
      </div>
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" className="hidden" onChange={e => upload(e.target.files?.[0])} />
      {!slides.length && <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">Aucune diapositive personnalisée.</p>}
      <div className="space-y-3">
        {slides.map((slide, position) => (
          <div key={slide.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[160px_1fr]">
            <div>
              <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg border bg-muted">
                {slide.media_url
                  ? slide.media_type === 'video'
                    ? <video src={slide.media_url} muted loop autoPlay playsInline className="h-full w-full object-cover" />
                    : <img src={slide.media_url} alt="" className="h-full w-full object-cover" />
                  : <Film className="h-6 w-6 text-muted-foreground" />}
              </div>
              <button type="button" onClick={() => pick(slide.id)} disabled={!!uploadingId} className="mt-2 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border text-xs font-medium hover:bg-accent disabled:opacity-50">
                {uploadingId === slide.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}Image ou vidéo
              </button>
            </div>
            <div className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
                <Field label="Surtitre" compact><input value={slide.kicker} maxLength={60} onChange={e => update(slide.id, { kicker: e.target.value })} className="field" placeholder="Nouveauté" /></Field>
                <Field label="Titre" compact><input value={slide.title} maxLength={120} onChange={e => update(slide.id, { title: e.target.value })} className="field" placeholder="Les nouvelles machines à café sont arrivées" /></Field>
              </div>
              <Field label="Texte" compact><textarea rows={2} value={slide.text} maxLength={300} onChange={e => update(slide.id, { text: e.target.value })} className="field py-2" /></Field>
              <div className="flex flex-wrap items-center gap-2">
                <input value={slide.media_url} onChange={e => update(slide.id, { media_url: e.target.value.trim(), media_type: /\.(mp4|webm)(\?|$)/i.test(e.target.value) ? 'video' : slide.media_type })} aria-label="Adresse de l’image ou de la vidéo" className="field min-w-0 flex-1 text-xs" placeholder="https://… ou importez un fichier" />
                <select value={slide.media_type} onChange={e => update(slide.id, { media_type: e.target.value as KioskShowcaseSlide['media_type'] })} aria-label="Type de média" className="field w-auto text-xs"><option value="image">Image</option><option value="video">Vidéo</option></select>
                <button type="button" onClick={() => move(slide.id, -1)} disabled={position === 0} aria-label="Monter" className="rounded-lg border p-2 hover:bg-accent disabled:opacity-40"><ArrowUp className="h-4 w-4" /></button>
                <button type="button" onClick={() => move(slide.id, 1)} disabled={position === slides.length - 1} aria-label="Descendre" className="rounded-lg border p-2 hover:bg-accent disabled:opacity-40"><ArrowDown className="h-4 w-4" /></button>
                <button type="button" onClick={() => onChange(current => current.filter(item => item.id !== slide.id))} aria-label="Supprimer la diapositive" className="rounded-lg border border-red-200 p-2 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReviewLinkField({ value, invalid, onChange }: { value: string; invalid: boolean; onChange: (value: string) => void }) {
  const qr = useQrCode(!invalid && value.trim() ? value.trim() : null, 240);
  return (
    <div className="grid gap-4 rounded-lg border p-3 sm:grid-cols-[1fr_auto]">
      <div>
        <Field label="Lien d’avis Google"><input value={value} onChange={e => onChange(e.target.value.trim())} placeholder="https://g.page/r/…/review" aria-invalid={invalid} className={`field ${invalid ? 'border-red-400 focus:ring-red-300' : ''}`} /></Field>
        {invalid && <span className="mt-1 block text-xs text-red-600">Le lien doit commencer par https:// ({REVIEW_URL_MAX} caractères maximum).</span>}
        <p className="mt-2 text-xs text-muted-foreground">Dans votre fiche Google Business Profile : <strong>Demander des avis</strong> → copiez le lien. Le kiosque affiche alors une page « Votre avis compte » avec ce QR code dans la vitrine, sur l’accueil et après l’envoi d’une demande.</p>
        {value && !invalid && <a href={value} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"><ExternalLink className="h-3.5 w-3.5" />Tester le lien</a>}
      </div>
      {qr && <img src={qr} alt="QR code de l’avis Google" className="h-28 w-28 justify-self-center rounded-lg border bg-white p-1" />}
    </div>
  );
}

function ChoiceList({ title, values, selected, onToggle }: { title: string; values: Array<{ value: string; label: string }>; selected: string[]; onToggle: (value: string) => void }) {
  return <div><div className="mb-2 flex items-center justify-between"><h4 className="text-sm font-semibold">{title}</h4><span className="text-xs text-muted-foreground">{selected.length ? `${selected.length} sélectionné(s)` : 'Toutes'}</span></div><div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border p-2">{values.map(item => <label key={item.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"><input type="checkbox" checked={selected.includes(item.value)} onChange={() => onToggle(item.value)} className="h-4 w-4 rounded" /><span className="truncate">{item.label}</span></label>)}{!values.length && <p className="p-3 text-center text-xs text-muted-foreground">Aucune valeur</p>}</div></div>;
}

function Toggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3"><span><span className="block text-sm font-medium">{label}</span><span className="mt-0.5 block text-xs text-muted-foreground">{description}</span></span><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-1 h-4 w-4" /></label>;
}

function StatusBadge({ status }: { status: KioskRequestStatus }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLES[status]}`}>{STATUS_LABELS[status]}</span>;
}

function TabButton({ active, icon, label, onClick }: { active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return <button onClick={onClick} className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-medium transition ${active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{icon}{label}</button>;
}

function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return <section className="space-y-4 rounded-xl border bg-card p-4"><h3 className="flex items-center gap-2 font-semibold">{icon}{title}</h3>{children}</section>;
}

function Field({ label, children, compact = false }: { label: string; children: ReactNode; compact?: boolean }) {
  return <label className="block"><span className={`${compact ? 'text-[11px]' : 'text-sm'} mb-1.5 block font-medium text-muted-foreground`}>{label}</span>{children}</label>;
}

function PageState({ children }: { children: ReactNode }) {
  return <div className="flex min-h-[55vh] flex-col items-center justify-center gap-3 p-6 text-muted-foreground">{children}</div>;
}
