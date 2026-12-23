import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, BadgeCheck, Check, FileText, History, ChevronDown, ChevronLeft, ChevronRight, Expand, Languages, Loader2,
  Package, RotateCcw, Search, ShoppingCart, Star, UserRound, WifiOff, X,
} from 'lucide-react';
import {
  KioskRequestError, KioskService, type KioskAgentProductInfo, type KioskCategory, type KioskLanguage, type KioskProduct, type KioskPublicProfile, type KioskSector, type KioskSubcategory,
} from '../../utils/kioskService';
import type { Client } from '../../utils/supabaseClients';
import { AgentProductLine, ClientPicker, ProductRow, ViewToggle, type KioskView } from './KioskAgentParts';
import { DEFAULT_KIOSK_ACCENT, isHexColor, readableTextOn } from '../../utils/kioskColors';
import { sectorLabel } from '../../utils/sectorLabel';
import { subcategoryLabel } from '../../utils/productSubcategories';
import { SHOWCASE_COPY } from '../../utils/kioskShowcase';
import { KioskReviewPage, KioskShowcase, ReviewInvite } from './KioskShowcase';
import { isAppLaunch, isKioskDevice, markKioskAppWindow, rememberKioskToken } from '../../utils/kioskApp';
import { KioskExitDialog, KioskExitLink, KioskExitTapZone } from './KioskExit';
import { KioskOfflineStatus, KioskPhotoPrompt } from './KioskOffline';
import { keepsKiosk, refreshKioskCopy } from '../../utils/kioskDeviceCopy';
import { keepRequest, serverUnreachable } from '../../utils/offlineRequests';
import { KIOSK_CATEGORY_VALUES } from '../../utils/kioskCategories';
import { KIOSK_SORTS, sortSeries, type KioskSort } from '../../utils/kioskSort';
import { copy, fmt, LANGUAGE_NAMES, withCount, type KioskCopy } from './kioskCopy';
import {
  Chip, FilterGroup, FiltersButton, FiltersPanel, KioskImageViewer, KioskInput, ProductCard, ProductDialog, ReviewLine, Steps,
} from './KioskParts';
import { useMediaQuery } from '../../hooks/useMediaQuery';

type Stage = 'welcome' | 'catalog' | 'review' | 'submitted';
type CartLine = { product: KioskProduct; quantity: number };
type FatalState = { kind: 'gone' | 'temporary'; message: string };
type CustomerDetails = { name: string; phone: string; email: string; note: string };
type PickedClient = Pick<Client, 'id' | 'full_name' | 'phone_number' | 'client_code'>;
type SavedSession = {
  cart: Record<string, CartLine>;
  client?: PickedClient | null;
  customer: CustomerDetails;
  deferContact: boolean;
  stage: Extract<Stage, 'welcome' | 'catalog' | 'review'>;
  language: KioskLanguage | null;
  expiresAt: number;
};

/**
 * Sales mode: a signed-in staff member uses the kiosk with a client (see
 * KioskAgentPage). No inactivity reset or showcase, stock and both prices on
 * the products, a client picker, and the request goes to that staff member,
 * or becomes a quote at once. The public kiosk is unchanged without it.
 */
export interface KioskAgentMode {
  token: string;
  userName: string;
  onExit: () => void;
  onOpenQuote: (quoteId: string) => void;
  onOpenRequests: () => void;
}
// A selection in progress survives closing the app for a working day.
const AGENT_SESSION_MS = 12 * 60 * 60_000;
const VIEW_KEY = 'stocky-kiosk-agent-view';

const EMPTY_CUSTOMER: CustomerDetails = { name: '', phone: '', email: '', note: '' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9\s().-]{7,24}$/;
const PAGE_SIZE = 48;
// Cards whose photo loads at once: the first row on any screen. The others
// load as they are scrolled near, so a page of 48 cards does not start 48
// downloads together.
const EAGER_CARDS = 8;
// Products per row on a landscape tablet (lg and up), scaled down on smaller
// screens. 0 keeps the automatic layout that grows with the screen width.
// Automatic: as many 176 px (or wider) columns as the screen holds, with
// 4:5 cards: 4 on an iPad in portrait, 5 in landscape (product names stay
// readable on two lines), 6 on a 1280 px tablet.
const GRID_CLASSES: Record<number, string> = {
  0: 'grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-2 lg:grid-cols-3',
  4: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4',
  5: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5',
  6: 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-6',
};
// While the welcome screen is idle, pick up settings changed from the admin
// page (disabled kiosk, renewed link, prices, colours) without a reload.
const PROFILE_REFRESH_MS = 5 * 60_000;
const UNAVAILABLE_RETRY_MS = 30_000;

const isValidPhone = (value: string) => {
  const normalized = value.trim();
  const digitCount = normalized.replace(/\D/g, '').length;
  return PHONE_RE.test(normalized) && digitCount >= 7 && digitCount <= 15;
};

/** Translate a failed kiosk call into a message for the customer, in their language. */
function describeKioskError(error: unknown, t: KioskCopy): string {
  const status = error instanceof KioskRequestError ? error.status : null;
  const server = error instanceof KioskRequestError ? error.serverMessage || '' : error instanceof Error ? error.message : '';
  if (status === 429) return t.tooManyRequests;
  if (status === 404) return t.unavailable;
  if (/products? (are|is) unavailable|unavailable products?/i.test(server)) return t.productsUnavailable;
  if (/name and phone|customer name/i.test(server)) return t.required;
  if (/invalid (customer )?phone/i.test(server)) return t.invalidPhone;
  if (/email is required/i.test(server)) return t.emailRequired;
  if (/invalid (customer )?email/i.test(server)) return t.invalidEmail;
  if (status === null || (typeof navigator !== 'undefined' && !navigator.onLine)) return t.networkError;
  return t.genericError;
}

const scrollToY = (y: number) => window.scrollTo({ top: y });

// An accidental reload (or the tablet browser discarding the tab) should not
// lose a selection in progress. The copy lives in sessionStorage — this tab
// only — and expires with the kiosk's inactivity timeout.
// In sales mode it is kept on the device (localStorage), under its own key.
const sessionKey = (token: string, agent: boolean) => `${agent ? 'stocky-kiosk-agent-session' : 'stocky-kiosk-session'}:${token}`;
const sessionStore = (agent: boolean): Storage => (agent ? localStorage : sessionStorage);

function readSavedSession(token: string, agent = false): SavedSession | null {
  try {
    const raw = sessionStore(agent).getItem(sessionKey(token, agent));
    if (!raw) return null;
    const saved = JSON.parse(raw) as SavedSession;
    if (!saved || typeof saved.expiresAt !== 'number' || saved.expiresAt < Date.now()) {
      sessionStore(agent).removeItem(sessionKey(token, agent));
      return null;
    }
    return saved;
  } catch {
    return null;
  }
}

function writeSavedSession(token: string, session: SavedSession | null, agent = false) {
  try {
    if (session) sessionStore(agent).setItem(sessionKey(token, agent), JSON.stringify(session));
    else sessionStore(agent).removeItem(sessionKey(token, agent));
  } catch { /* storage full or disabled: the session simply is not kept */ }
}

function readView(): KioskView {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

export default function KioskPage({ agent }: { agent?: KioskAgentMode } = {}) {
  const params = useParams();
  const token = agent?.token ?? params.token ?? '';
  const agentMode = !!agent;
  const [saved] = useState(() => readSavedSession(token, agentMode));
  const [profile, setProfile] = useState<KioskPublicProfile | null>(null);
  const [brands, setBrands] = useState<string[]>([]);
  const [sectors, setSectors] = useState<KioskSector[]>([]);
  const [featured, setFeatured] = useState<KioskProduct[]>([]);
  // Sales mode skips the welcome screen: staff go straight to the products.
  const [stage, setStage] = useState<Stage>(agentMode ? (saved?.stage === 'review' ? 'review' : 'catalog') : saved?.stage || 'welcome');
  const [client, setClient] = useState<PickedClient | null>(saved?.client || null);
  const [agentInfo, setAgentInfo] = useState<Record<string, KioskAgentProductInfo>>({});
  const [view, setViewState] = useState<KioskView>(() => (agentMode ? readView() : 'grid'));
  const setView = (value: KioskView) => { setViewState(value); try { localStorage.setItem(VIEW_KEY, value); } catch { /* not kept */ } };
  const [chosenLanguage, setChosenLanguage] = useState<KioskLanguage | null>(saved?.language || null);
  const [customer, setCustomer] = useState<CustomerDetails>(saved?.customer || EMPTY_CUSTOMER);
  const [deferContact, setDeferContact] = useState(saved?.deferContact || false);
  const [formError, setFormError] = useState('');
  const [products, setProducts] = useState<KioskProduct[]>([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState<KioskCategory | null>(null);
  const [brand, setBrand] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [sector, setSector] = useState<string | null>(null);
  // Brand → its series on this kiosk (empty until the kiosk migration runs).
  const [brandSeries, setBrandSeries] = useState<Record<string, string[]>>({});
  const [series, setSeries] = useState<string | null>(null);
  // Subcategory inside Ustensiles / Mobilier; offered once a type or sector is chosen.
  const [subcategory, setSubcategory] = useState<string | null>(null);
  const [subcategories, setSubcategories] = useState<KioskSubcategory[]>([]);
  const [brandsOpen, setBrandsOpen] = useState(false);
  // Brands (and series) that still have products for the other filters;
  // null until known, or when the kiosk function is older: then all brands.
  const [filteredBrands, setFilteredBrands] = useState<{ brands: string[]; brand_series: Record<string, string[]> } | null>(null);
  const [sort, setSort] = useState<KioskSort>('relevance');
  // A series belongs to one brand: changing brand clears it.
  const chooseBrand = (value: string) => { setBrand(value); setSeries(null); };
  const [cart, setCart] = useState<Record<string, CartLine>>(saved?.cart || {});
  const [selectedProduct, setSelectedProduct] = useState<KioskProduct | null>(null);
  const [zoomProduct, setZoomProduct] = useState<KioskProduct | null>(null);
  // Extra images of the open product (main image first), loaded on open.
  const [productImages, setProductImages] = useState<Record<string, string[]>>({});
  const selectedBarcode = selectedProduct?.barcode;
  const selectedImage = selectedProduct?.image ?? null;
  useEffect(() => {
    if (!selectedBarcode || !token || productImages[selectedBarcode]) return;
    let cancelled = false;
    KioskService.productImages(token, selectedBarcode, selectedImage).then(images => {
      if (!cancelled) setProductImages(current => ({ ...current, [selectedBarcode]: images }));
    });
    return () => { cancelled = true; };
  }, [selectedBarcode, selectedImage, token, productImages]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [resetSecondsLeft, setResetSecondsLeft] = useState(0);
  // Two-column review only on a wide landscape screen; vertical screens get
  // one column and a send bar pinned to the bottom.
  const wideReview = useMediaQuery('(orientation: landscape) and (min-width: 1024px)');
  const landscape = useMediaQuery('(orientation: landscape)');
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogReload, setCatalogReload] = useState(0);
  const [submitting, setSubmitting] = useState<false | 'send' | 'quote'>(false);
  const [fatal, setFatal] = useState<FatalState | null>(null);
  const [requestNumber, setRequestNumber] = useState('');
  const [idleWarning, setIdleWarning] = useState(false);
  const [idleSecondsLeft, setIdleSecondsLeft] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  // Showcase ("vitrine"): the attract loop shown over an idle welcome screen.
  const [showcase, setShowcase] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  // Only a device set up as a kiosk by staff offers a way out of kiosk mode.
  const [kioskDevice] = useState(isKioskDevice);
  // A kiosk app added to an iPad home screen from this very page starts here:
  // this window is then the kiosk app (see kioskDeviceRedirect).
  useEffect(() => { if (!agentMode && isAppLaunch()) markKioskAppWindow(token); }, [agentMode, token]);
  // A kiosk tablet works without internet; a visitor's own browser does not.
  const [kioskTablet] = useState(() => !agentMode && keepsKiosk());
  const worksOffline = agentMode || kioskTablet;
  /** Goes up when the tablet's copy was brought up to date. */
  const [copyReady, setCopyReady] = useState(0);
  const [exitOpen, setExitOpen] = useState(false);
  const openExit = useCallback(() => setExitOpen(true), []);
  const closeExit = useCallback(() => setExitOpen(false), []);
  const showcaseStarted = useRef(false);
  const showcaseEnabled = useRef(false);
  const idleWarningTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleDeadline = useRef(0);
  // Filters of the page currently on screen, so returning from the review
  // step keeps the loaded pages instead of starting over at page one.
  const loadedCatalogKey = useRef<string | null>(null);
  const catalogRequest = useRef(0);
  const catalogScroll = useRef(0);

  const customerLanguages: KioskLanguage[] = profile?.customer_languages?.length ? profile.customer_languages : [profile?.language || 'fr'];
  const language: KioskLanguage = chosenLanguage && customerLanguages.includes(chosenLanguage) ? chosenLanguage : profile?.language || 'fr';
  const t = copy[language];
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const accent = profile && isHexColor(profile.accent_color) ? profile.accent_color : DEFAULT_KIOSK_ACCENT;
  const onAccent = readableTextOn(accent);

  const cartLines = useMemo(() => Object.values(cart), [cart]);
  const cartQuantity = useMemo(() => cartLines.reduce((sum, line) => sum + line.quantity, 0), [cartLines]);
  const cartTotal = useMemo(() => cartLines.reduce((sum, line) => sum + (line.product.price || 0) * line.quantity, 0), [cartLines]);
  const sessionDirty = cartLines.length > 0 || Object.values(customer).some(value => value.trim() !== '');
  const canDeferContact = profile?.allow_deferred_contact !== false;
  const deferring = canDeferContact && deferContact;
  showcaseEnabled.current = !agentMode && profile?.showcase_enabled === true;
  const reviewUrl = profile?.google_review_url || null;

  const loadProfile = useCallback(async (quiet: boolean) => {
    if (!quiet) setLoading(true);
    try {
      const data = await KioskService.loadPublic(token);
      setProfile(data.profile);
      // Kiosk apps installed before the per-kiosk start address start on
      // /kiosk/app, which reopens this kiosk.
      if (!agentMode) rememberKioskToken(token);
      if (kioskTablet && navigator.onLine) {
        refreshKioskCopy(token, data.profile, data.sectors || [], KioskService.snapshot)
          .then(() => setCopyReady(value => value + 1))
          .catch(error => console.warn('[offline] kiosk copy not updated:', error));
      }
      setBrands(data.brands || []);
      setSectors(data.sectors || []);
      setBrandSeries(data.brand_series || {});
      setFatal(null);
      // Featured products are a bonus: the kiosk works the same without them.
      KioskService.listPublicProducts(token, { featuredOnly: true, page: 0, pageSize: 24 })
        .then(result => setFeatured(result.products))
        .catch(() => undefined);
    } catch (error) {
      const gone = error instanceof KioskRequestError && error.status === 404;
      // A quiet background refresh that fails transiently keeps the kiosk
      // running on the settings it already has.
      if (gone) setFatal({ kind: 'gone', message: '' });
      else if (!quiet) setFatal({ kind: 'temporary', message: error instanceof Error ? error.message : '' });
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [agentMode, kioskTablet, token]);

  const clearIdleTimers = useCallback(() => {
    if (idleWarningTimer.current) clearTimeout(idleWarningTimer.current);
    if (idleResetTimer.current) clearTimeout(idleResetTimer.current);
  }, []);

  const resetSession = useCallback(() => {
    clearIdleTimers();
    setCustomer(EMPTY_CUSTOMER);
    setDeferContact(false);
    setCart({});
    setClient(null);
    setChosenLanguage(null);
    setFeaturedOnly(false);
    setSector(null);
    setQuery('');
    setDebouncedQuery('');
    setCategory(null);
    setBrand('');
    setSeries(null);
    setSubcategory(null);
    setBrandsOpen(false);
    setSort('relevance');
    setOnlyAvailable(false);
    setSelectedProduct(null);
    setZoomProduct(null);
    setFiltersOpen(false);
    setRequestNumber('');
    setReviewOpen(false);
    setShowcase(showcaseEnabled.current);
    setIdleWarning(false);
    setFormError('');
    setCatalogError('');
    setProducts([]);
    setTotalProducts(0);
    loadedCatalogKey.current = null;
    catalogScroll.current = 0;
    setStage(agentMode ? 'catalog' : 'welcome');
    scrollToY(0);
    loadProfile(true);
  }, [agentMode, clearIdleTimers, loadProfile]);

  const armIdleReset = useCallback(() => {
    clearIdleTimers();
    setIdleWarning(false);
    // Staff with a client are never interrupted.
    if (agentMode || !profile || stage === 'submitted') return;
    // The welcome screen is safe to leave alone only when nothing has been
    // entered yet; otherwise a customer who tapped back and walked away
    // would hand their selection to the next person.
    if (stage === 'welcome' && !sessionDirty) return;
    const totalMs = profile.inactivity_timeout_seconds * 1000;
    const warningMs = Math.max(10_000, totalMs - 20_000);
    idleDeadline.current = Date.now() + totalMs;
    idleWarningTimer.current = setTimeout(() => setIdleWarning(true), warningMs);
    idleResetTimer.current = setTimeout(resetSession, totalMs);
    const kept = readSavedSession(token);
    if (kept) writeSavedSession(token, { ...kept, expiresAt: idleDeadline.current });
  }, [agentMode, clearIdleTimers, profile, resetSession, sessionDirty, stage, token]);

  useEffect(() => {
    if (!idleWarning) return;
    const tick = () => setIdleSecondsLeft(Math.max(0, Math.ceil((idleDeadline.current - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [idleWarning]);

  useEffect(() => {
    if (!profile) return;
    if (!sessionDirty || stage === 'submitted') { writeSavedSession(token, null, agentMode); return; }
    writeSavedSession(token, {
      cart, customer, deferContact, language: chosenLanguage, client,
      stage: stage === 'review' || stage === 'catalog' ? stage : 'welcome',
      expiresAt: Date.now() + (agentMode ? AGENT_SESSION_MS : profile.inactivity_timeout_seconds * 1000),
    }, agentMode);
  }, [agentMode, cart, chosenLanguage, client, customer, deferContact, profile, sessionDirty, stage, token]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, []);

  useEffect(() => { loadProfile(false); }, [loadProfile]);

  // The showcase opens with the kiosk (unless a saved session is being
  // resumed) and stops as soon as it is turned off from the settings.
  useEffect(() => {
    if (!profile) return;
    if (!profile.showcase_enabled || agentMode) { setShowcase(false); return; }
    if (showcaseStarted.current) return;
    showcaseStarted.current = true;
    if (stage === 'welcome' && !sessionDirty) setShowcase(true);
  }, [profile]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back to the showcase once the welcome screen has been left untouched,
  // through a full reset: the language, search and filters picked by the
  // previous visitor must not greet the next one.
  const showcaseIdleSeconds = profile?.showcase_idle_seconds || 45;
  const showcaseAllowed = !agentMode && profile?.showcase_enabled === true;
  useEffect(() => {
    if (!showcaseAllowed || showcase || reviewOpen || stage !== 'welcome' || sessionDirty) return;
    let timer = setTimeout(resetSession, showcaseIdleSeconds * 1000);
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(resetSession, showcaseIdleSeconds * 1000);
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    events.forEach(event => window.addEventListener(event, restart, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach(event => window.removeEventListener(event, restart));
    };
  }, [resetSession, reviewOpen, sessionDirty, showcase, showcaseAllowed, showcaseIdleSeconds, stage]);

  // An unattended tablet must recover by itself: keep retrying while the
  // kiosk is unavailable (network down, kiosk re-enabled later…).
  useEffect(() => {
    if (!fatal) return;
    const timer = setInterval(() => loadProfile(true), UNAVAILABLE_RETRY_MS);
    return () => clearInterval(timer);
  }, [fatal, loadProfile]);

  useEffect(() => {
    // A refreshed profile re-arms the idle timer, so never refresh while an
    // abandoned selection is still waiting to be cleared.
    if (fatal || stage !== 'welcome' || sessionDirty) return;
    const timer = setInterval(() => loadProfile(true), PROFILE_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') loadProfile(true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [fatal, loadProfile, sessionDirty, stage]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  // Price sorts only where prices are shown (the kiosk function also ignores them).
  const effectiveSort: KioskSort = !profile?.show_prices && sort.startsWith('price') ? 'relevance' : sort;
  // The brand row only offers brands that still have products for the
  // category, sector, search and availability chosen.
  useEffect(() => {
    if (!profile || stage !== 'catalog') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => KioskService.listPublicBrands(token, { search: debouncedQuery, category, onlyAvailable, featuredOnly, sector }))
        .then(result => {
          if (cancelled) return;
          setFilteredBrands({ brands: result.brands || [], brand_series: result.brand_series || {} });
          setSubcategories(result.subcategories || []);
        })
        .catch(() => { if (!cancelled) { setFilteredBrands(null); setSubcategories([]); } });
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [profile, stage, token, debouncedQuery, category, onlyAvailable, featuredOnly, sector]);

  // A subcategory belongs to a type: changing the type or sector clears it.
  useEffect(() => { setSubcategory(null); }, [category, sector]);

  const catalogKey = JSON.stringify([debouncedQuery, category, brand, series, subcategory, effectiveSort, onlyAvailable, featuredOnly, sector, catalogReload]);

  useEffect(() => {
    if (!profile || stage !== 'catalog' || loadedCatalogKey.current === catalogKey) return;
    const requestId = ++catalogRequest.current;
    setCatalogLoading(true);
    setCatalogError('');
    KioskService.listPublicProducts(token, { search: debouncedQuery, category, brand, series, subcategory, sort: effectiveSort, onlyAvailable, featuredOnly, sector, page: 0, pageSize: PAGE_SIZE })
      .then(data => {
        if (requestId !== catalogRequest.current) return;
        loadedCatalogKey.current = catalogKey;
        setProducts(data.products);
        setTotalProducts(data.total);
        setPage(0);
      })
      .catch(error => { if (requestId === catalogRequest.current) setCatalogError(describeKioskError(error, t)); })
      .finally(() => { if (requestId === catalogRequest.current) setCatalogLoading(false); });
    // `t` only changes with the profile language, which already re-runs this.
  }, [brand, catalogKey, category, debouncedQuery, effectiveSort, featuredOnly, onlyAvailable, profile, sector, series, subcategory, stage, token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (stage === 'catalog') {
      const y = catalogScroll.current;
      requestAnimationFrame(() => scrollToY(y));
    }
  }, [stage]);

  useEffect(() => {
    armIdleReset();
    const activity = () => armIdleReset();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    events.forEach(event => window.addEventListener(event, activity, { passive: true }));
    return () => {
      events.forEach(event => window.removeEventListener(event, activity));
      clearIdleTimers();
    };
  }, [armIdleReset, clearIdleTimers]);

  const successSeconds = profile?.success_screen_seconds || 20;
  useEffect(() => {
    if (stage !== 'submitted' || agentMode) return;
    const deadline = Date.now() + successSeconds * 1000;
    const timer = setTimeout(resetSession, successSeconds * 1000);
    // Visible countdown, so the next customer knows the screen clears itself.
    const tick = () => setResetSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const ticker = setInterval(tick, 1000);
    return () => { clearTimeout(timer); clearInterval(ticker); };
  }, [agentMode, successSeconds, resetSession, stage]);

  // Sales mode: stock and both prices of the products on screen (and in the
  // selection), fetched once per product.
  const cartBarcodes = Object.keys(cart).join(',');
  useEffect(() => {
    if (!agentMode) return;
    const missing = Array.from(new Set([...products.map(product => product.barcode), ...(cartBarcodes ? cartBarcodes.split(',') : [])]))
      .filter(barcode => !agentInfo[barcode]);
    if (!missing.length) return;
    let cancelled = false;
    KioskService.agentProductInfo(missing)
      .then(rows => {
        if (cancelled) return;
        setAgentInfo(current => {
          const next = { ...current };
          rows.forEach(row => { next[row.barcode] = row; });
          return next;
        });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [agentMode, products, cartBarcodes]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A kiosk that hides prices still shows staff the retail price. */
  const priced = (product: KioskProduct): KioskProduct => (
    agentMode && product.price == null && agentInfo[product.barcode]
      ? { ...product, price: agentInfo[product.barcode].retail_price }
      : product
  );

  const changeQuantity = (product: KioskProduct, delta: number) => {
    setCart(current => {
      const existing = current[product.barcode]?.quantity || 0;
      const quantity = Math.min(999, Math.max(0, existing + delta));
      if (quantity === 0) {
        const next = { ...current };
        delete next[product.barcode];
        return next;
      }
      return { ...current, [product.barcode]: { product: priced(product), quantity } };
    });
  };

  const setQuantity = (product: KioskProduct, value: number) => {
    const current = cart[product.barcode]?.quantity || 0;
    changeQuantity(product, Math.min(999, Math.max(0, value)) - current);
  };

  const loadMore = async () => {
    if (catalogLoading || products.length >= totalProducts) return;
    const requestId = ++catalogRequest.current;
    const nextPage = page + 1;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const data = await KioskService.listPublicProducts(token, {
        search: debouncedQuery, category, brand, series, subcategory, sort: effectiveSort, onlyAvailable, featuredOnly, sector, page: nextPage, pageSize: PAGE_SIZE,
      });
      // Filters changed while this page was loading: it belongs to another list.
      if (requestId !== catalogRequest.current) return;
      setProducts(current => [...current, ...data.products]);
      setPage(nextPage);
    } catch (error) {
      if (requestId === catalogRequest.current) setCatalogError(describeKioskError(error, t));
    } finally {
      if (requestId === catalogRequest.current) setCatalogLoading(false);
    }
  };

  const retryCatalog = () => {
    if (products.length && loadedCatalogKey.current === catalogKey) loadMore();
    else setCatalogReload(value => value + 1);
  };

  const openReview = () => {
    catalogScroll.current = window.scrollY;
    setStage('review');
    scrollToY(0);
  };

  const submit = async (convert = false) => {
    if (!cartLines.length || submitting) return;
    if (convert && deferring) {
      setFormError('Pour créer le devis, renseignez le nom et le téléphone du client.');
      return;
    }
    if (!deferring) {
      if (customer.name.trim().length < 2 || !customer.phone.trim()) {
        setFormError(t.required);
        return;
      }
      if (!isValidPhone(customer.phone)) {
        setFormError(t.invalidPhone);
        return;
      }
      if (profile?.require_email && !customer.email.trim()) {
        setFormError(t.emailRequired);
        return;
      }
      if (customer.email.trim() && !EMAIL_RE.test(customer.email.trim())) {
        setFormError(t.invalidEmail);
        return;
      }
    }
    setFormError('');
    setSubmitting(convert ? 'quote' : 'send');
    try {
      const submissionCustomer = deferring
        ? { name: '', phone: '', email: '', note: customer.note }
        : customer;
      const items = cartLines.map(line => ({ barcode: line.product.barcode, quantity: line.quantity }));
      const offline = worksOffline ? { ref: crypto.randomUUID() } : undefined;
      const keep = async () => {
        await keepRequest({ id: offline!.ref, token, customer: submissionCustomer, items, deferContact: deferring, clientId: deferring ? null : client?.id }, agentMode);
        setRequestNumber('');
        setStage('submitted');
      };
      if (worksOffline && !convert && !navigator.onLine) { await keep(); return; }
      if (agent && !navigator.onLine) {
        // Sales mode without internet: the quote is made on the device.
        const { createQuoteOffline } = await import('../../utils/kioskOffline');
        const quoteId = await createQuoteOffline(token, agent.userName, customer, items, client?.id);
        writeSavedSession(token, null, true);
        agent.onOpenQuote(quoteId);
        return;
      }
      // The connection can fail while sending: a tablet then keeps the request.
      const send = async <T,>(work: Promise<T>): Promise<T | null> => {
        try { return await work; } catch (error) {
          if (!worksOffline || convert || !serverUnreachable(error)) throw error;
          await keep();
          return null;
        }
      };
      if (agent) {
        const result = await send(KioskService.agentSubmit(token, submissionCustomer, items, {
          deferContact: deferring, clientId: deferring ? null : client?.id, convert, ...(offline && !convert ? { offline } : {}),
        }));
        if (!result) return;
        if (result.quote?.quote_id) {
          writeSavedSession(token, null, true);
          agent.onOpenQuote(result.quote.quote_id);
          return;
        }
        setRequestNumber(result.request_number);
        setStage('submitted');
        return;
      }
      const result = await send(KioskService.submit(token, submissionCustomer, items, deferring, ...(offline ? [offline] : [])));
      if (!result) return;
      setRequestNumber(result.request_number);
      setStage('submitted');
    } catch (error) {
      setFormError(agent && !navigator.onLine && error instanceof Error ? error.message : describeKioskError(error, t));
    } finally {
      setSubmitting(false);
    }
  };

  const selectCategory = (value: KioskCategory | null, featuredSelection = false) => {
    setCategory(value);
    setFeaturedOnly(featuredSelection);
  };

  const requestFullscreen = () => document.documentElement.requestFullscreen?.().catch(() => {});

  if (loading) return <KioskCentered><Loader2 className="h-10 w-10 animate-spin text-slate-400" /><p>{t.loading}</p></KioskCentered>;
  if (fatal || !profile) {
    const temporary = fatal?.kind !== 'gone';
    return (
      <KioskCentered>
        <WifiOff className="h-12 w-12 text-slate-400" />
        <h1 className="text-2xl font-bold">{t.unavailable}</h1>
        {temporary && <p className="max-w-md text-slate-500">{t.temporarilyUnavailable}</p>}
        <button onClick={() => loadProfile(false)} className="mt-2 min-h-14 rounded-2xl border-2 border-slate-300 bg-white px-8 text-lg font-bold">
          <RotateCcw className="inline h-5 w-5 me-2" />{t.retry}
        </button>
        {/* A renewed or disabled link would otherwise trap the tablet on this screen. */}
        {kioskDevice && <KioskExitLink t={t} />}
      </KioskCentered>
    );
  }

  const showPrices = agentMode || profile.show_prices;
  const sendButton = agentMode ? (
    <div className="grid gap-2 sm:grid-cols-2">
      <button onClick={() => submit(true)} disabled={!cartLines.length || !!submitting || deferring} className="min-h-16 w-full rounded-2xl px-4 text-lg font-bold disabled:opacity-40 active:scale-[0.99]" style={{ backgroundColor: accent, color: onAccent }}>
        {submitting === 'quote' ? <Loader2 className="mx-auto h-7 w-7 animate-spin" /> : <><FileText className="inline h-5 w-5 me-2" />Créer le devis</>}
      </button>
      <button onClick={() => submit(false)} disabled={!cartLines.length || !!submitting} className="min-h-16 w-full rounded-2xl border-2 border-slate-300 bg-white px-4 text-lg font-bold text-slate-800 disabled:opacity-40 active:scale-[0.99]">
        {submitting === 'send' ? <Loader2 className="mx-auto h-7 w-7 animate-spin" /> : <><Check className="inline h-5 w-5 me-2" />Enregistrer la demande</>}
      </button>
    </div>
  ) : (
    <button onClick={() => submit()} disabled={!cartLines.length || !!submitting || (!online && !worksOffline)} className="min-h-16 w-full rounded-2xl px-6 text-xl font-bold disabled:opacity-40 active:scale-[0.99]" style={{ backgroundColor: accent, color: onAccent }}>
      {submitting ? <Loader2 className="mx-auto h-7 w-7 animate-spin" /> : <><Check className="inline h-6 w-6 me-2" />{t.confirm}</>}
    </button>
  );

  const activeFilterCount = (sector ? 1 : 0) + (subcategory ? 1 : 0) + (brand ? 1 : 0) + (series ? 1 : 0) + (onlyAvailable ? 1 : 0);
  const clearFilters = () => { selectCategory(null); setSector(null); setSubcategory(null); chooseBrand(''); setOnlyAvailable(false); };
  // Subcategory chips: only once a type or a sector narrows the list down.
  const shownSubcategories = category || sector ? subcategories.filter(item => !category || item.kiosk_category === category) : [];
  // "Clear all" under the header also empties the search.
  const clearAll = () => { clearFilters(); setQuery(''); setDebouncedQuery(''); };
  const categoryLabel = featuredOnly ? `★ ${t.featured}` : category ? t[category] : '';
  const sortOptions = KIOSK_SORTS.filter(value => profile.show_prices || !value.startsWith('price'));
  const sortLabel: Record<KioskSort, string> = {
    relevance: t.sortRelevance, price_asc: t.sortPriceAsc, price_desc: t.sortPriceDesc,
    name: t.sortName, available: t.sortAvailable, newest: t.sortNewest,
  };
  // The chosen brand stays listed even if the other filters no longer match it.
  const shownBrands = filteredBrands ? (brand && !filteredBrands.brands.includes(brand) ? [brand, ...filteredBrands.brands] : filteredBrands.brands) : brands;
  const seriesOf = (value: string) => sortSeries((filteredBrands?.brand_series ?? brandSeries)[value] || []);
  const brandSeriesList = brand ? seriesOf(brand) : [];
  const sectorName = (id: string) => { const item = sectors.find(s => s.id === id); return item ? sectorLabel(item, language) : ''; };

  const brandBlock = (
    <>
      {profile.logo_url ? <img src={profile.logo_url} alt={profile.company_name} className="mb-8 h-28 w-56 object-contain" /> : <div className="mb-8 h-24 w-24 rounded-3xl flex items-center justify-center shadow-xl" style={{ backgroundColor: accent, color: onAccent }}><Package className="h-12 w-12" /></div>}
      <p className="mb-3 text-lg font-semibold tracking-wide text-slate-500">{profile.company_name}</p>
    </>
  );

  return (
    <div dir={dir} className={`min-h-dvh bg-slate-50 text-slate-900 select-none ${online ? '' : 'pt-9'}`} style={{ '--kiosk-accent': accent, '--kiosk-on-accent': onAccent } as CSSProperties}>
      {!online && (
        <div className="fixed inset-x-0 top-0 z-[70] flex h-9 items-center justify-center gap-2 bg-amber-500 px-4 text-xs sm:text-sm font-semibold text-white">
          <WifiOff className="h-4 w-4" /> {agentMode ? 'Hors ligne : devis et demandes seront envoyés dès le retour de la connexion.' : worksOffline ? t.offlineKept : t.offline}
        </div>
      )}

      {stage === 'welcome' && showcase && showcaseAllowed && (
        <KioskShowcase
          profile={profile} language={language} languages={customerLanguages} accent={accent} onAccent={onAccent}
          onLanguage={setChosenLanguage}
          onStart={() => { setShowcase(false); setStage('catalog'); }}
          onReview={() => setReviewOpen(true)}
        />
      )}

      {stage === 'welcome' && !(showcase && showcaseAllowed) && (
        <main className="relative min-h-dvh flex flex-col items-center justify-center px-6 py-16 text-center bg-gradient-to-br from-white via-slate-50 to-slate-100">
          {/* Staff control, kept out of the customer's way. */}
          <button onClick={requestFullscreen} className="absolute top-[calc(1.25rem+env(safe-area-inset-top))] end-5 h-12 w-12 rounded-2xl flex items-center justify-center text-slate-300 active:bg-slate-100" aria-label="Fullscreen">
            <Expand className="h-5 w-5" />
          </button>
          {customerLanguages.length > 1 && (
            <div role="group" aria-label={t.language} className="absolute top-[calc(1.25rem+env(safe-area-inset-top))] start-5 flex items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm">
              <Languages className="mx-2 h-5 w-5 text-slate-400" />
              {customerLanguages.map(code => <button key={code} lang={code} onClick={() => setChosenLanguage(code)} aria-pressed={language === code} className={`min-h-11 rounded-xl px-3 text-base font-bold ${language === code ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>{LANGUAGE_NAMES[code]}</button>)}
            </div>
          )}
          {kioskDevice || kioskTablet ? <KioskExitTapZone onTrigger={openExit}>{brandBlock}</KioskExitTapZone> : brandBlock}
          <h1 className="max-w-3xl text-4xl md:text-6xl font-black tracking-tight">{profile.greeting_title}</h1>
          <p className="mt-5 max-w-2xl text-xl md:text-2xl leading-relaxed text-slate-600">{profile.greeting_message}</p>
          <ol className="mt-10 grid w-full max-w-3xl gap-3 text-start sm:grid-cols-3">
            {[t.how1, t.how2, t.how3].map((step, i) => (
              <li key={step} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white/80 p-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-base font-black text-white">{i + 1}</span>
                <span className="text-base font-bold leading-snug text-slate-700">{step}</span>
              </li>
            ))}
          </ol>
          <button onClick={() => setStage('catalog')} className="mt-10 min-h-16 min-w-64 rounded-2xl px-10 text-xl font-bold shadow-xl active:scale-[0.98] transition" style={{ backgroundColor: accent, color: onAccent }}>
            {t.start} <ChevronRight className="inline h-6 w-6 ms-2 rtl:rotate-180" />
          </button>
          {reviewUrl && (
            <button onClick={() => setReviewOpen(true)} className="mt-4 inline-flex min-h-14 items-center gap-2 rounded-2xl border-2 border-slate-200 bg-white px-7 text-lg font-bold text-slate-700 shadow-sm active:scale-[0.98]">
              <Star className="h-5 w-5 fill-amber-400 text-amber-400" />{SHOWCASE_COPY[language].review}
            </button>
          )}
        </main>
      )}

      {stage === 'catalog' && (
        <div className="min-h-dvh pb-[calc(6.5rem+env(safe-area-inset-bottom))]">
          {/* Compact sticky header: search and product type stay at hand,
              the other filters live in a panel so products fill the screen. */}
          <header className={`sticky ${online ? 'top-0' : 'top-9'} z-40 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur`}>
            <div className="mx-auto flex max-w-[1800px] items-center gap-2 px-3 pt-3 sm:gap-3">
              {agent
                ? <button onClick={agent.onExit} aria-label="Quitter le mode vendeur" title="Retour à Stocky" className="h-14 w-14 shrink-0 rounded-2xl border-2 border-slate-200 bg-white flex items-center justify-center"><ArrowLeft className="h-6 w-6" /></button>
                : <button onClick={() => setStage('welcome')} aria-label={t.home} className="h-14 w-14 shrink-0 rounded-2xl border-2 border-slate-200 bg-white flex items-center justify-center"><ArrowLeft className="h-6 w-6 rtl:rotate-180" /></button>}
              {profile.logo_url && <img src={profile.logo_url} alt="" className="hidden md:block h-10 w-24 object-contain" />}
              <div className="relative min-w-0 flex-1">
                <Search className="absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t.search} className="h-14 w-full rounded-2xl border-2 border-slate-200 bg-slate-50 ps-12 pe-12 text-lg outline-none focus:bg-white focus:border-slate-900" />
                {query && <button onClick={() => setQuery('')} aria-label={t.close} className="absolute end-2 top-1/2 h-10 w-10 -translate-y-1/2 flex items-center justify-center"><X className="h-5 w-5" /></button>}
              </div>
              <FiltersButton count={activeFilterCount} label={t.filters} onClick={() => setFiltersOpen(true)} />
              {agent
                ? <span className="hidden lg:inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800"><BadgeCheck className="h-4 w-4" />Mode vendeur · {agent.userName}</span>
                : <div className="hidden xl:block ps-2"><Steps current={0} t={t} accent={accent} onAccent={onAccent} /></div>}
            </div>
            {/* The product types scroll sideways; the brands button stays pinned
                at the end, so it is never pushed off a portrait screen. */}
            <div className="mx-auto flex max-w-[1800px] items-center gap-2 px-3 py-2.5">
              <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <div role="group" aria-label={t.categories} className="flex min-w-max gap-2">
                  <Chip active={!category && !featuredOnly} label={t.all} onClick={() => selectCategory(null)} />
                  {featured.length > 0 && <Chip active={featuredOnly} label={`★ ${t.featured}`} onClick={() => selectCategory(null, true)} />}
                  {KIOSK_CATEGORY_VALUES.map(value => <Chip key={value} active={category === value} label={t[value]} onClick={() => selectCategory(value)} />)}
                </div>
              </div>
              {shownBrands.length > 0 && (
                <div className="flex max-w-[45%] shrink-0 items-center gap-2">
                  <span aria-hidden="true" className="w-px self-stretch bg-slate-200" />
                  {/* Shows the chosen brand and series, so the row can stay closed. */}
                  <Chip active={brandsOpen || !!brand}
                    label={<span className="inline-flex max-w-full items-center gap-1.5"><span className="truncate">{brand ? `${brand}${series ? ` · ${series}` : ''}` : t.brands}</span><ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${brandsOpen ? 'rotate-180' : ''}`} /></span>}
                    onClick={() => setBrandsOpen(open => !open)} />
                </div>
              )}
            </div>
            {shownSubcategories.length > 0 && (
              <div className="mx-auto max-w-[1800px] overflow-x-auto border-t border-slate-100 px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <div role="group" aria-label={t.subcategories} data-testid="kiosk-subcategories" className="flex min-w-max gap-2">
                  <Chip active={!subcategory} label={t.all} onClick={() => setSubcategory(null)} />
                  {shownSubcategories.map(item => (
                    <Chip key={`${item.kiosk_category}|${item.name}`} active={subcategory === item.name}
                      label={subcategoryLabel(item.name, language)} onClick={() => setSubcategory(item.name)} />
                  ))}
                </div>
              </div>
            )}
            {/* One row: the brands, then once a brand is chosen, that brand and its series. */}
            {brandsOpen && shownBrands.length > 0 && (
              <div className="mx-auto max-w-[1800px] overflow-x-auto border-t border-slate-100 bg-slate-50 px-3 py-2.5">
                {brand ? (
                  <div role="group" aria-label={brandSeriesList.length > 0 ? t.series : brand} className="flex min-w-max items-center gap-2">
                    <button type="button" onClick={() => chooseBrand('')} aria-label={t.allBrands}
                      className="flex min-h-11 items-center gap-1 rounded-xl px-2 text-sm font-bold text-slate-500 active:bg-slate-200">
                      <ChevronLeft aria-hidden="true" className="h-4 w-4 rtl:rotate-180" />{t.brands}
                    </button>
                    <span className="rounded-xl px-1 text-base font-extrabold text-slate-900">{brand}</span>
                    {brandSeriesList.length > 0 && (
                      <>
                        <span aria-hidden="true" className="mx-1 w-px self-stretch bg-slate-200" />
                        <span className="text-sm font-bold text-slate-500">{t.series}</span>
                        <Chip active={!series} label={t.all} onClick={() => setSeries(null)} />
                        {brandSeriesList.map(value => <Chip key={value} active={series === value} label={value} onClick={() => setSeries(value)} />)}
                      </>
                    )}
                  </div>
                ) : (
                  <div role="group" aria-label={t.brands} className="flex min-w-max gap-2">
                    {shownBrands.map(value => <Chip key={value} active={false} label={<BrandLabel name={value} series={seriesOf(value)} />} onClick={() => chooseBrand(value)} />)}
                  </div>
                )}
              </div>
            )}
          </header>

          <main className="mx-auto max-w-[1800px] px-3 pt-3">
            <div className="mb-3 flex min-h-9 flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-slate-500">{totalProducts} {t.products}</p>
              {debouncedQuery && <ActivePill label={`« ${debouncedQuery} »`} onRemove={() => { setQuery(''); setDebouncedQuery(''); }} removeLabel={t.remove} />}
              {categoryLabel && <ActivePill label={categoryLabel} onRemove={() => selectCategory(null)} removeLabel={t.remove} />}
              {sector && <ActivePill label={sectorName(sector)} onRemove={() => setSector(null)} removeLabel={t.remove} />}
              {subcategory && <ActivePill label={subcategoryLabel(subcategory, language)} onRemove={() => setSubcategory(null)} removeLabel={t.remove} />}
              {brand && !brandsOpen && <ActivePill label={brand} onRemove={() => chooseBrand('')} removeLabel={t.remove} />}
              {series && !brandsOpen && <ActivePill label={`${t.series} ${series}`} onRemove={() => setSeries(null)} removeLabel={t.remove} />}
              {onlyAvailable && <ActivePill label={t.availableOnly} onRemove={() => setOnlyAvailable(false)} removeLabel={t.remove} />}
              {(category || featuredOnly || activeFilterCount > 0 || debouncedQuery) && <button onClick={clearAll} className="min-h-9 rounded-lg px-2 text-sm font-bold text-slate-500 underline-offset-2 active:bg-slate-100">{t.clearFilters}</button>}
              {catalogLoading && <Loader2 className="ms-auto h-5 w-5 animate-spin" style={{ color: accent }} />}
              <label className={`flex items-center gap-2 text-sm font-bold text-slate-500 ${catalogLoading ? '' : 'ms-auto'}`}>
                <span className="hidden sm:inline">{t.sort}</span>
                <select value={effectiveSort} onChange={event => setSort(event.target.value as KioskSort)} aria-label={t.sort}
                  className="min-h-11 rounded-xl border-2 border-slate-200 bg-white px-3 text-base font-bold text-slate-800 outline-none focus:border-slate-900">
                  {sortOptions.map(value => <option key={value} value={value}>{sortLabel[value]}</option>)}
                </select>
              </label>
              {agentMode && <ViewToggle view={view} onChange={setView} />}
            </div>
            {catalogError && (
              <div role="alert" className="mb-3 flex flex-col gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-900 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex items-center gap-3 font-semibold"><AlertTriangle className="h-6 w-6 shrink-0" />{products.length ? catalogError : `${t.catalogError} ${catalogError}`}</p>
                <button onClick={retryCatalog} disabled={catalogLoading} className="min-h-12 shrink-0 rounded-xl bg-amber-600 px-6 font-bold text-white disabled:opacity-50"><RotateCcw className="inline h-5 w-5 me-2" />{t.retry}</button>
              </div>
            )}
            {!catalogLoading && !catalogError && products.length === 0 ? (
              <div className="rounded-3xl border-2 border-dashed border-slate-200 bg-white py-24 text-center"><Search className="mx-auto h-12 w-12 text-slate-300" /><p className="mt-4 text-xl font-semibold text-slate-500">{t.noProducts}</p></div>
            ) : (
              agentMode && view === 'list' ? (
                <div data-testid="kiosk-list" className="grid gap-2 lg:grid-cols-2">
                  {products.map(item => {
                    const product = priced(item);
                    return (
                      <ProductRow
                        key={product.barcode} product={product} quantity={cart[product.barcode]?.quantity || 0}
                        info={agentInfo[product.barcode]} placeholderLogo={profile.logo_url} t={t} accent={accent}
                        onOpen={() => setSelectedProduct(product)} onChange={delta => changeQuantity(product, delta)}
                      />
                    );
                  })}
                </div>
              ) : (
                <div data-testid="kiosk-grid" className={`grid gap-2 ${GRID_CLASSES[profile.grid_columns] || GRID_CLASSES[0]}`}>
                  {products.map((item, index) => {
                    const product = priced(item);
                    return (
                      <ProductCard
                        key={product.barcode} product={product} quantity={cart[product.barcode]?.quantity || 0}
                        showPrice={showPrices} showAvailability={!agentMode && profile.show_availability} placeholderLogo={profile.logo_url}
                        t={t} accent={accent} eager={index < EAGER_CARDS}
                        extra={agentMode ? <AgentProductLine info={agentInfo[product.barcode]} /> : undefined}
                        onOpen={() => setSelectedProduct(product)} onZoom={() => setZoomProduct(product)}
                        onChange={delta => changeQuantity(product, delta)}
                      />
                    );
                  })}
                </div>
              )
            )}
            {products.length < totalProducts && <button onClick={loadMore} disabled={catalogLoading} className="mx-auto mt-6 flex min-h-14 min-w-52 items-center justify-center rounded-2xl border-2 border-slate-300 bg-white px-8 text-lg font-bold disabled:opacity-50">{catalogLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : t.loadMore}</button>}
          </main>

          <FiltersPanel
            open={filtersOpen} title={t.filters} closeLabel={t.close}
            onClose={() => setFiltersOpen(false)} onReset={clearFilters}
            resetLabel={t.clearFilters} showLabel={withCount(t.showResults, totalProducts)}
          >
            {sectors.length > 0 && (
              <FilterGroup label={t.sector}>
                <Chip active={!sector} label={t.allSectors} onClick={() => setSector(null)} />
                {sectors.map(item => <Chip key={item.id} active={sector === item.id} label={sectorLabel(item, language)} onClick={() => setSector(item.id)} />)}
              </FilterGroup>
            )}
            {shownBrands.length > 0 && (
              <FilterGroup label={t.brand}>
                <Chip active={!brand} label={t.allBrands} onClick={() => chooseBrand('')} />
                {shownBrands.map(value => <Chip key={value} active={brand === value} label={<BrandLabel name={value} series={seriesOf(value)} />} onClick={() => chooseBrand(value)} />)}
              </FilterGroup>
            )}
            {brandSeriesList.length > 0 && (
              <FilterGroup label={t.series}>
                <Chip active={!series} label={t.all} onClick={() => setSeries(null)} />
                {brandSeriesList.map(value => <Chip key={value} active={series === value} label={value} onClick={() => setSeries(value)} />)}
              </FilterGroup>
            )}
            <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-2xl border-2 border-slate-200 px-4 text-base font-bold">
              {t.availableOnly}
              <input type="checkbox" checked={onlyAvailable} onChange={event => setOnlyAvailable(event.target.checked)} className="h-6 w-6 accent-slate-900" />
            </label>
          </FiltersPanel>

          {cartQuantity > 0 && <button onClick={openReview} className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto flex min-h-16 max-w-2xl items-center justify-between rounded-2xl px-5 shadow-2xl active:scale-[0.99]" style={{ backgroundColor: accent, color: onAccent }}><span className="flex items-center gap-3 text-lg font-bold"><span className="h-10 min-w-10 rounded-xl bg-white/20 px-2 flex items-center justify-center">{cartQuantity}</span><ShoppingCart className="h-6 w-6" />{t.cart}</span>{showPrices && <strong className="text-lg tabular-nums">{fmt(cartTotal)} DH</strong>}</button>}
        </div>
      )}

      {stage === 'review' && (
        <div className="min-h-dvh">
          <header className={`sticky ${online ? 'top-0' : 'top-9'} z-40 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur`}>
            <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-3 px-4 py-3">
              <button onClick={() => setStage('catalog')} className="min-h-14 inline-flex items-center gap-2 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base font-bold"><ArrowLeft className="h-5 w-5 rtl:rotate-180" /> {t.back}</button>
              {agent
                ? <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800"><BadgeCheck className="h-4 w-4" />Mode vendeur</span>
                : <div className="hidden sm:block"><Steps current={1} t={t} accent={accent} onAccent={onAccent} /></div>}
            </div>
          </header>
          {/* Landscape: selection on the left, details and sending on the right.
              Vertical screens: one column with the send button pinned below. */}
          <main className={`mx-auto max-w-[1400px] p-4 md:p-6 ${wideReview ? 'grid grid-cols-[minmax(0,1fr)_460px] items-start gap-6' : 'pb-[calc(9rem+env(safe-area-inset-bottom))]'}`}>
            <section>
              <h1 className="text-3xl md:text-4xl font-black">{t.review}</h1>
              <p className="mt-1 text-base font-semibold text-slate-500">{t.selection} · {cartQuantity} {t.items}</p>
              <div className="mt-5 space-y-2.5">
                {cartLines.map(line => <ReviewLine key={line.product.barcode} line={line} showPrice={showPrices} placeholderLogo={profile.logo_url} accent={accent} removeLabel={t.remove} zoomLabel={t.zoom} onSet={quantity => setQuantity(line.product, quantity)} onZoom={() => setZoomProduct(line.product)} />)}
              </div>
              {!cartLines.length && <div className="mt-5 rounded-2xl bg-white p-12 text-center text-lg text-slate-500">{t.empty}</div>}
            </section>

            <aside className={wideReview ? 'sticky top-24 flex max-h-[calc(100dvh-7.5rem)] flex-col gap-4' : 'mt-6 space-y-4'}>
              <section className={`rounded-3xl border border-slate-200 bg-white p-5 ${wideReview ? 'min-h-0 overflow-y-auto' : ''}`}>
                <div className="flex items-center gap-3"><div className="h-11 w-11 shrink-0 rounded-2xl bg-slate-900 text-white flex items-center justify-center"><UserRound className="h-5 w-5" /></div><h2 className="text-xl font-black">{t.details}</h2></div>
                {agentMode ? (
                  <div className={`mt-4 ${deferring ? 'opacity-45 pointer-events-none' : ''}`}>
                    <ClientPicker
                      selected={client}
                      onSelect={picked => {
                        setClient({ id: picked.id, full_name: picked.full_name, phone_number: picked.phone_number, client_code: picked.client_code });
                        setCustomer(c => ({ ...c, name: picked.full_name || '', phone: picked.phone_number || '', email: picked.email || '' }));
                        setFormError('');
                      }}
                      onClear={() => { setClient(null); setCustomer(c => ({ ...c, name: '', phone: '', email: '' })); }}
                    />
                    {!client && <p className="mt-3 text-sm font-bold text-slate-500">Ou nouveau client :</p>}
                  </div>
                ) : <p className="mt-2 text-sm leading-relaxed text-slate-500">{t.contactPrompt}</p>}
                <div className={`mt-4 grid gap-4 sm:grid-cols-2 ${deferring ? 'opacity-45' : ''} ${client ? 'hidden' : ''}`}>
                  <KioskInput label={t.name} value={customer.name} onChange={name => { setCustomer(c => ({ ...c, name })); setFormError(''); }} required={!deferring} disabled={deferring} />
                  <KioskInput label={t.phone} value={customer.phone} onChange={phone => { setCustomer(c => ({ ...c, phone })); setFormError(''); }} required={!deferring} disabled={deferring} inputMode="tel" />
                  <div className={wideReview ? 'sm:col-span-2' : ''}><KioskInput label={t.email} value={customer.email} onChange={email => { setCustomer(c => ({ ...c, email })); setFormError(''); }} required={!deferring && profile.require_email} disabled={deferring} inputMode="email" /></div>
                </div>
                <label className="mt-4 block"><span className="mb-1.5 block text-base font-bold">{t.note}</span><textarea value={customer.note} onChange={e => setCustomer(c => ({ ...c, note: e.target.value.slice(0, 500) }))} rows={2} className="w-full rounded-2xl border-2 border-slate-200 bg-white px-4 py-3 text-lg outline-none focus:border-slate-900 focus:ring-4 focus:ring-slate-900/10" /></label>
                {canDeferContact && (
                  <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl p-1">
                    <input type="checkbox" checked={deferContact} onChange={event => { setDeferContact(event.target.checked); setFormError(''); }} className="mt-0.5 h-6 w-6 shrink-0 accent-slate-900" />
                    <span><span className="block text-sm font-bold text-slate-700">{t.detailsLater}</span><span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{t.detailsLaterHelp}</span></span>
                  </label>
                )}
                {!agentMode && <p className="mt-4 text-xs leading-relaxed text-slate-400">{t.privacy}</p>}
              </section>

              {wideReview ? (
                <section className="shrink-0 rounded-3xl border border-slate-200 bg-white p-5">
                  {showPrices && <div className="flex items-center justify-between text-xl font-black"><span>{t.total}</span><span className="tabular-nums">{fmt(cartTotal)} DH</span></div>}
                  {!agentMode && <p className={`${profile.show_prices ? 'mt-2' : ''} text-xs leading-relaxed text-slate-500`}>{t.nonBinding}</p>}
                  {formError && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 font-semibold text-red-700">{formError}</p>}
                  <div className="mt-4">{sendButton}</div>
                </section>
              ) : (
                !agentMode && <p className="px-1 text-xs leading-relaxed text-slate-500">{t.nonBinding}</p>
              )}
            </aside>
          </main>

          {!wideReview && (
            <div className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur">
              <div className="mx-auto max-w-3xl">
                {formError && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 font-semibold text-red-700">{formError}</p>}
                <div className="flex items-center gap-4">
                  {showPrices && <div className="shrink-0"><p className="text-xs font-bold uppercase text-slate-500">{t.total}</p><p className="text-xl font-black tabular-nums">{fmt(cartTotal)} DH</p></div>}
                  <div className="flex-1">{sendButton}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {stage === 'submitted' && (
        <main className="min-h-dvh flex items-center justify-center p-6 text-center">
          {/* Landscape: the review QR gets its own column, so the card fits a
              short screen (1280×720 at 150 % scaling) without scrolling. */}
          <section className={`w-full rounded-3xl bg-white p-8 shadow-xl border border-slate-200 ${reviewUrl && landscape ? 'grid max-w-5xl grid-cols-[minmax(0,1fr)_minmax(0,360px)] items-stretch gap-8' : 'max-w-2xl md:p-12'}`}>
            <div>
              <div className="mx-auto mb-5 flex justify-center"><Steps current={2} t={t} accent={accent} onAccent={onAccent} /></div>
              <div className="mx-auto h-20 w-20 rounded-full flex items-center justify-center" style={{ backgroundColor: accent, color: onAccent }}><Check className="h-10 w-10" /></div>
              <h1 className="mt-5 text-4xl font-black">{agentMode ? 'Demande enregistrée' : requestNumber ? t.requestSent : t.requestKept}</h1>
              <p className="mt-3 text-xl leading-relaxed text-slate-600">{!requestNumber ? (agentMode ? 'Elle sera envoyée dès le retour de la connexion, puis visible dans « Demandes kiosque ».' : t.requestKeptMessage) : agentMode ? 'Elle vous est assignée dans « Demandes kiosque ».' : t.requestMessage}</p>
              {requestNumber && <div className="mx-auto mt-6 max-w-md rounded-2xl bg-slate-100 p-5"><p className="text-sm font-bold uppercase tracking-wider text-slate-500">{t.requestNumber}</p><p className="mt-2 text-3xl font-black tracking-wide">{requestNumber}</p></div>}
              {reviewUrl && !landscape && <ReviewInvite url={reviewUrl} language={language} />}
              {agent ? (
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <button onClick={resetSession} className="min-h-14 rounded-2xl px-8 text-lg font-bold" style={{ backgroundColor: accent, color: onAccent }}><RotateCcw className="inline h-5 w-5 me-2" />Nouvelle demande</button>
                  <button onClick={agent.onOpenRequests} className="min-h-14 rounded-2xl border-2 border-slate-300 bg-white px-8 text-lg font-bold"><History className="inline h-5 w-5 me-2" />Mes demandes</button>
                </div>
              ) : (
                <>
                  <button onClick={resetSession} className="mt-6 min-h-14 rounded-2xl px-8 text-lg font-bold" style={{ backgroundColor: accent, color: onAccent }}><RotateCcw className="inline h-5 w-5 me-2" />{t.reset}</button>
                  <p className="mt-3 text-sm font-semibold text-slate-400" aria-live="off">{withCount(t.resetIn, resetSecondsLeft)}</p>
                  <div className="mx-auto mt-2 h-1 max-w-xs overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-slate-300 transition-[width] duration-1000 ease-linear" style={{ width: `${(resetSecondsLeft / successSeconds) * 100}%` }} />
                  </div>
                </>
              )}
            </div>
            {reviewUrl && landscape && <div className="flex"><ReviewInvite url={reviewUrl} language={language} aside /></div>}
          </section>
        </main>
      )}

      {selectedProduct && <ProductDialog product={priced(selectedProduct)} quantity={cart[selectedProduct.barcode]?.quantity || 0} showPrice={showPrices} showAvailability={!agentMode && profile.show_availability}
        extra={agentMode ? <AgentProductLine info={agentInfo[selectedProduct.barcode]} compact /> : undefined} placeholderLogo={profile.logo_url} t={t} accent={accent} onClose={() => setSelectedProduct(null)} images={productImages[selectedProduct.barcode]} onZoom={image => setZoomProduct({ ...selectedProduct, image: image ?? selectedProduct.image })} onChange={delta => changeQuantity(selectedProduct, delta)} />}

      {zoomProduct && <KioskImageViewer product={zoomProduct} images={productImages[zoomProduct.barcode]} t={t} onClose={() => setZoomProduct(null)} />}

      {reviewOpen && reviewUrl && <KioskReviewPage url={reviewUrl} language={language} accent={accent} onAccent={onAccent} onClose={() => setReviewOpen(false)} />}

      {exitOpen && (
        <KioskExitDialog t={t} onClose={closeExit} canLeave={kioskDevice}>
          {kioskTablet && <KioskOfflineStatus token={token} ready={copyReady} />}
        </KioskExitDialog>
      )}
      {kioskTablet && <KioskPhotoPrompt token={token} ready={copyReady} />}

      {idleWarning && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 p-5 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl bg-white p-8 text-center shadow-2xl"><div aria-live="polite" className="mx-auto flex h-24 w-24 items-center justify-center rounded-full border-4 border-amber-400 text-4xl font-black tabular-nums text-amber-600">{idleSecondsLeft}<span className="ms-0.5 text-lg">{t.seconds}</span></div><h2 className="mt-5 text-3xl font-black">{t.idleTitle}</h2><p className="mt-3 text-lg text-slate-600">{t.idleText}</p><button onClick={armIdleReset} className="mt-7 min-h-14 w-full rounded-2xl text-lg font-bold" style={{ backgroundColor: accent, color: onAccent }}>{t.stay}</button></div>
        </div>
      )}
    </div>
  );
}

function ActivePill({ label, onRemove, removeLabel }: { label: string; onRemove: () => void; removeLabel: string }) {
  return (
    <span className="inline-flex min-h-9 items-center gap-1 rounded-full bg-slate-900 ps-3 pe-1 text-sm font-bold text-white">
      {label}
      <button onClick={onRemove} aria-label={`${removeLabel} ${label}`} className="flex h-7 w-7 items-center justify-center rounded-full active:bg-white/20"><X className="h-4 w-4" /></button>
    </span>
  );
}

function KioskCentered({ children }: { children: ReactNode }) {
  return <main className="min-h-dvh flex flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center text-slate-600">{children}</main>;
}

/** A brand chip; brands with series show them, so customers know there is a next step. */
function BrandLabel({ name, series }: { name: string; series: string[] }) {
  if (!series.length) return <>{name}</>;
  return (
    <span className="inline-flex items-center gap-1.5">
      {name}
      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-500">{series.join(' · ')}</span>
    </span>
  );
}
