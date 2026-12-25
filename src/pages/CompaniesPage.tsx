// @ts-nocheck
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Building2, Plus, Edit, Trash2, X, Check, Loader, Search,
  ChevronLeft, ChevronRight, Upload, Image, Save, ArrowLeft,
  Phone, Mail, Globe, Hash, FileText, Eye, Palette, MessageCircle, Send, Stamp,
  Bot, Zap, ToggleLeft, ToggleRight
} from 'lucide-react';
import { SupabaseCompaniesService } from '../utils/supabaseCompanies';
import { CashStampDutyField, LegalIdsWarning, PaymentDaysField, TaxAttestationField, TvaRateField, VatExemptionField } from '../components/settings/BillingSettingsFields';
import { VatReturnSettingsFields } from '../components/settings/VatReturnSettingsFields';
import { vatSettingsFieldsError } from '../accounting/vatReturn';
import { billingSettingsError, iceError, normalizeIce } from '../utils/legalIds';
import {
  CompanySettingsService, CompanySettings, QuoteVisibleFields, QuoteStyle, DEFAULT_SHARE_TEMPLATES
} from '../utils/companySettings';
import { PageHeader } from '../components/PageHeader';
import { RowMenu } from '../components/lists/RowMenu';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../hooks/useAuth';
import { useNavigate } from 'react-router-dom';
import { Company } from '../types';
import { AI_MODEL_PRESETS } from '../utils/aiModels';

const COMPANIES_PER_PAGE = 15;


type CompanyFormData = {
  name: string;
  address: string;
  phone: string;
  phone2: string;
  email: string;
  website: string;
  ice: string;
  rc: string;
  if_number: string;
  payment_terms: string;
};

const emptyForm: CompanyFormData = {
  name: '', address: '', phone: '', phone2: '', email: '',
  website: '', ice: '', rc: '', if_number: '', payment_terms: ''
};

const FIELD_LABELS: Partial<Record<keyof QuoteVisibleFields, string>> = {
  showLogo: "Logo de l'entreprise",
  showCompanyAddress: "Adresse de l'entreprise",
  showCompanyPhone: "Téléphone de l'entreprise",
  showCompanyEmail: "Email de l'entreprise",
  showCompanyWebsite: "Site web de l'entreprise",
  showCompanyICE: "ICE de l'entreprise",
  showClientICE: 'ICE du client',
  showTVA: 'Afficher TVA (détail HT/TVA/TTC)',
  showNotes: 'Notes / Remarques',
  showPaymentTerms: 'Conditions de paiement',
  showValidityDate: 'Date de validité du devis',
};

const TEMPLATE_DEFINITIONS = [
  {
    id: 'classic' as const,
    name: 'Classique',
    desc: 'En-tête épuré, tableaux avec couleur d\'accent, totaux surlignés',
    preview: (color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="#f8f9fc" rx="3"/>
        <rect x="0" y="0" width="120" height="3" fill={color}/>
        <rect x="0" y="157" width="120" height="3" fill={color}/>
        <rect x="75" y="7" width="38" height="10" rx="2" fill={color}/>
        <text x="94" y="14" textAnchor="middle" fill="white" fontSize="6" fontWeight="bold">DEVIS</text>
        <rect x="8" y="8" width="55" height="4" rx="1" fill={color} opacity="0.15"/>
        <rect x="8" y="8" width="14" height="4" rx="1" fill={color}/>
        <rect x="8" y="13" width="55" height="4" rx="1" fill="#f0f0f0"/>
        <rect x="8" y="13" width="14" height="4" rx="1" fill={color}/>
        <rect x="8" y="24" width="104" height="1" fill={color} opacity="0.5"/>
        <rect x="8" y="27" width="104" height="5" rx="0" fill={color}/>
        <rect x="8" y="32" width="104" height="4" fill="#f8f9fc"/>
        <rect x="8" y="36" width="104" height="4" fill="#f0f4ff"/>
        <rect x="8" y="40" width="104" height="4" fill="#f8f9fc"/>
        <rect x="8" y="44" width="104" height="4" fill="#f0f4ff"/>
        <rect x="76" y="130" width="36" height="8" rx="1" fill={color} opacity="0.15"/>
        <rect x="76" y="130" width="36" height="8" rx="1" fill={color} opacity="0.3"/>
        <text x="94" y="136" textAnchor="middle" fill={color} fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
  {
    id: 'modern' as const,
    name: 'Moderne',
    desc: 'Bandeau plein en haut, logo blanc, fond sombre pour l\'en-tête',
    preview: (color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="#f8f9fc" rx="3"/>
        <rect x="0" y="0" width="120" height="30" fill={color}/>
        <text x="60" y="12" textAnchor="middle" fill="white" fontSize="7" fontWeight="bold">ENTREPRISE</text>
        <text x="60" y="22" textAnchor="middle" fill="white" fontSize="5" opacity="0.8">DEVIS N° 2025-001</text>
        <rect x="8" y="36" width="104" height="5" fill={color} opacity="0.12" rx="1"/>
        <rect x="8" y="36" width="104" height="5" fill={color} rx="1"/>
        <rect x="8" y="41" width="104" height="4" fill="#f8f9fc"/>
        <rect x="8" y="45" width="104" height="4" fill="#f0f4ff"/>
        <rect x="8" y="49" width="104" height="4" fill="#f8f9fc"/>
        <rect x="8" y="53" width="104" height="4" fill="#f0f4ff"/>
        <rect x="76" y="130" width="36" height="8" rx="1" fill={color}/>
        <text x="94" y="136" textAnchor="middle" fill="white" fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
  {
    id: 'executive' as const,
    name: 'Exécutif',
    desc: 'Double colonne info client/entreprise, ligne accent sobre',
    preview: (color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="#f8f9fc" rx="3"/>
        <rect x="0" y="0" width="4" height="160" fill={color}/>
        <text x="14" y="12" fill={color} fontSize="7" fontWeight="bold">FACTURE</text>
        <rect x="14" y="15" width="80" height="1" fill={color} opacity="0.4"/>
        <rect x="14" y="19" width="45" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="14" y="24" width="35" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="70" y="19" width="42" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="70" y="24" width="32" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="8" y="33" width="104" height="5" fill={color} rx="1"/>
        <rect x="8" y="38" width="104" height="4" fill="#f8f9fc"/>
        <rect x="8" y="42" width="104" height="4" fill="#f5f5f5"/>
        <rect x="8" y="46" width="104" height="4" fill="#f8f9fc"/>
        <rect x="76" y="130" width="36" height="8" rx="1" fill={color} opacity="0.15"/>
        <text x="94" y="136" textAnchor="middle" fill={color} fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
  {
    id: 'minimal' as const,
    name: 'Minimaliste',
    desc: 'Noir & blanc strict, pas de couleur dans le tableau, typographie seule',
    preview: (_color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="white" rx="3"/>
        <rect x="0" y="0" width="120" height="1" fill="#222"/>
        <rect x="0" y="159" width="120" height="1" fill="#222"/>
        <text x="60" y="13" textAnchor="middle" fill="#111" fontSize="8" fontWeight="bold" letterSpacing="3">DEVIS</text>
        <rect x="8" y="17" width="104" height="0.8" fill="#111"/>
        <rect x="8" y="22" width="35" height="3" fill="#eee" rx="1"/>
        <rect x="8" y="27" width="25" height="3" fill="#eee" rx="1"/>
        <rect x="75" y="22" width="37" height="3" fill="#eee" rx="1"/>
        <rect x="75" y="27" width="27" height="3" fill="#eee" rx="1"/>
        <rect x="8" y="34" width="104" height="0.8" fill="#333"/>
        <rect x="8" y="38" width="104" height="4" fill="#f5f5f5"/>
        <rect x="8" y="42" width="104" height="4" fill="white"/>
        <rect x="8" y="46" width="104" height="4" fill="#f5f5f5"/>
        <rect x="8" y="50" width="104" height="0.8" fill="#333"/>
        <rect x="76" y="130" width="36" height="8" rx="1" fill="#111"/>
        <text x="94" y="136" textAnchor="middle" fill="white" fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
  {
    id: 'sidebar' as const,
    name: 'Signet',
    desc: 'Bande verticale couleur à gauche, mise en page aérée à droite',
    preview: (color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="#f8f9fc" rx="3"/>
        <rect x="0" y="0" width="7" height="160" fill={color}/>
        <text x="16" y="13" fill={color} fontSize="8" fontWeight="bold">ENTREPRISE</text>
        <text x="112" y="13" textAnchor="end" fill="#1e1e1e" fontSize="7" fontWeight="bold">DEVIS</text>
        <line x1="16" y1="17" x2="112" y2="17" stroke={color} strokeWidth="0.5"/>
        <rect x="16" y="20" width="45" height="2" fill="#888" opacity="0.4"/>
        <rect x="16" y="23" width="40" height="2" fill="#888" opacity="0.3"/>
        <rect x="68" y="20" width="44" height="2" fill="#888" opacity="0.3"/>
        <rect x="68" y="23" width="36" height="2" fill="#888" opacity="0.3"/>
        <line x1="16" y1="28" x2="112" y2="28" stroke="#ccc" strokeWidth="0.3"/>
        <rect x="16" y="30" width="96" height="5" fill={color}/>
        <rect x="16" y="35" width="96" height="4" fill="white"/>
        <rect x="16" y="39" width="96" height="4" fill="#f0f4ff"/>
        <rect x="16" y="43" width="96" height="4" fill="white"/>
        <rect x="70" y="130" width="38" height="8" rx="1" fill={color} opacity="0.2"/>
        <text x="89" y="136" textAnchor="middle" fill={color} fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
  {
    id: 'banner' as const,
    name: 'Bandeau',
    desc: 'Titre centré en haut, client dans un encadré coloré',
    preview: (color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="#f8f9fc" rx="3"/>
        <rect x="0" y="0" width="120" height="2" fill={color}/>
        <text x="60" y="13" textAnchor="middle" fill={color} fontSize="10" fontWeight="bold">DEVIS</text>
        <line x1="42" y1="15" x2="78" y2="15" stroke={color} strokeWidth="0.5"/>
        <rect x="8" y="19" width="55" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="8" y="23" width="45" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="70" y="19" width="42" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="70" y="23" width="35" height="3" fill="#e8e8e8" rx="1"/>
        <rect x="8" y="29" width="104" height="16" rx="2" fill={color} opacity="0.1"/>
        <rect x="8" y="29" width="104" height="16" rx="2" stroke={color} strokeWidth="0.4" fill="none"/>
        <rect x="12" y="32" width="40" height="2" fill="#888" opacity="0.5"/>
        <rect x="12" y="36" width="30" height="2" fill="#888" opacity="0.4"/>
        <rect x="12" y="40" width="35" height="2" fill="#888" opacity="0.3"/>
        <rect x="8" y="48" width="104" height="5" fill={color}/>
        <rect x="8" y="53" width="104" height="4" fill="white"/>
        <rect x="8" y="57" width="104" height="4" fill="#f0f4ff"/>
        <rect x="70" y="130" width="38" height="8" rx="1" fill={color}/>
        <text x="89" y="136" textAnchor="middle" fill="white" fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
  {
    id: 'bold' as const,
    name: 'Impact',
    desc: 'En-tête sombre et contrasté, encadrés client/infos distincts',
    preview: (color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="#f8f9fc" rx="3"/>
        <rect x="0" y="0" width="120" height="28" fill="#1e1e1e"/>
        <rect x="116" y="0" width="4" height="28" fill={color}/>
        <text x="8" y="13" fill="white" fontSize="8" fontWeight="bold">ENTREPRISE</text>
        <text x="8" y="21" fill="#aaa" fontSize="5">Cuisine Pro</text>
        <rect x="68" y="4" width="42" height="20" rx="2" fill={color}/>
        <text x="89" y="17" textAnchor="middle" fill="white" fontSize="8" fontWeight="bold">DEVIS</text>
        <rect x="8" y="32" width="50" height="18" fill="#f5f5f5"/>
        <rect x="8" y="32" width="3" height="18" fill={color}/>
        <rect x="14" y="35" width="30" height="2" fill="#888" opacity="0.5"/>
        <rect x="14" y="39" width="25" height="2" fill="#888" opacity="0.4"/>
        <rect x="62" y="32" width="50" height="18" fill="#f5f5f5"/>
        <rect x="62" y="32" width="3" height="18" fill="#1e1e1e"/>
        <rect x="68" y="35" width="30" height="2" fill="#888" opacity="0.5"/>
        <rect x="68" y="39" width="25" height="2" fill="#888" opacity="0.4"/>
        <rect x="8" y="54" width="104" height="5" fill={color}/>
        <rect x="8" y="59" width="104" height="4" fill="white"/>
        <rect x="8" y="63" width="104" height="4" fill="#f5f5f5"/>
        <rect x="70" y="130" width="38" height="8" rx="1" fill={color}/>
        <text x="89" y="136" textAnchor="middle" fill="white" fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
  {
    id: 'split' as const,
    name: 'Bicolore',
    desc: 'Bandeau diagonal couleur / sombre, logo à gauche, titre à droite',
    preview: (color: string) => (
      <svg viewBox="0 0 120 160" className="w-full h-full">
        <rect width="120" height="160" fill="#f8f9fc" rx="3"/>
        <rect x="0" y="0" width="120" height="26" fill={color}/>
        <polygon points="60,0 120,0 120,26 48,26" fill="#1e1e1e"/>
        <line x1="60" y1="0" x2="48" y2="26" stroke="white" strokeWidth="0.8"/>
        <text x="8" y="16" fill="white" fontSize="8" fontWeight="bold">ENTREPRISE</text>
        <text x="112" y="17" textAnchor="end" fill={color} fontSize="10" fontWeight="bold">DEVIS</text>
        <rect x="8" y="32" width="50" height="20" rx="1" fill="white" stroke="#e0e0e0" strokeWidth="0.4"/>
        <rect x="8" y="32" width="50" height="5" fill={color}/>
        <rect x="62" y="32" width="50" height="20" rx="1" fill="white" stroke="#e0e0e0" strokeWidth="0.4"/>
        <rect x="62" y="32" width="50" height="5" fill="#1e1e1e"/>
        <rect x="8" y="58" width="104" height="5" fill={color}/>
        <rect x="8" y="63" width="104" height="4" fill="white"/>
        <rect x="8" y="67" width="104" height="4" fill="#f5f5f5"/>
        <rect x="8" y="71" width="104" height="4" fill="white"/>
        <rect x="70" y="130" width="38" height="8" rx="1" fill={color}/>
        <text x="89" y="136" textAnchor="middle" fill="white" fontSize="4" fontWeight="bold">TOTAL TTC</text>
      </svg>
    ),
  },
];

export default function CompaniesPage() {
  const { isSuperAdmin, authReady } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  // List state
  const [companies, setCompanies] = useState<Company[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createFormData, setCreateFormData] = useState<CompanyFormData>(emptyForm);
  const [isCreating, setIsCreating] = useState(false);

  // Edit (full settings panel) state
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [editSettings, setEditSettings] = useState<CompanySettings | null>(null);
  const [editLogoFile, setEditLogoFile] = useState<File | null>(null);
  const [editLogoPreview, setEditLogoPreview] = useState<string | null>(null);
  const [editStampFile, setEditStampFile] = useState<File | null>(null);
  const [editStampPreview, setEditStampPreview] = useState<string | null>(null);
  const [isEditLoading, setIsEditLoading] = useState(false);
  const [isEditSaving, setIsEditSaving] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const stampInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (authReady && !isSuperAdmin) { navigate('/'); }
  }, [authReady, isSuperAdmin, navigate]);

  const loadCompanies = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await SupabaseCompaniesService.getAllCompanies();
      setCompanies(data);
    } catch {
      showToast({ type: 'error', message: 'Erreur lors du chargement des sociétés' });
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => { loadCompanies(); }, [loadCompanies]);

  const filtered = React.useMemo(() => {
    if (!searchQuery.trim()) return companies;
    const q = searchQuery.toLowerCase();
    return companies.filter(c =>
      c.name.toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.phone || '').includes(q)
    );
  }, [companies, searchQuery]);

  const totalPages = Math.ceil(filtered.length / COMPANIES_PER_PAGE);
  const startIdx = (currentPage - 1) * COMPANIES_PER_PAGE;
  const currentCompanies = filtered.slice(startIdx, startIdx + COMPANIES_PER_PAGE);

  // ---- CREATE ----
  const handleCreate = async () => {
    if (!createFormData.name.trim()) {
      showToast({ type: 'error', message: 'Le nom de la société est requis' });
      return;
    }
    const iceProblem = iceError(createFormData.ice);
    if (iceProblem) {
      showToast({ type: 'error', message: iceProblem });
      return;
    }
    setIsCreating(true);
    try {
      await SupabaseCompaniesService.createCompany({ ...createFormData, ice: normalizeIce(createFormData.ice) } as any);
      showToast({ type: 'success', message: 'Société créée' });
      setShowCreateModal(false);
      setCreateFormData(emptyForm);
      await loadCompanies();
    } catch (err: any) {
      showToast({ type: 'error', message: err?.message || 'Erreur lors de la création' });
    } finally {
      setIsCreating(false);
    }
  };

  // ---- EDIT ----
  const openEdit = async (company: Company) => {
    setEditingCompany(company);
    setEditLogoFile(null);
    setEditLogoPreview(null);
    setEditStampFile(null);
    setEditStampPreview(null);
    setIsEditLoading(true);
    try {
      const settings = await CompanySettingsService.getSettings(company.id);
      setEditSettings(settings);
    } catch {
      showToast({ type: 'error', message: 'Erreur lors du chargement des paramètres' });
    } finally {
      setIsEditLoading(false);
    }
  };

  const handleEditLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEditLogoFile(file);
    const reader = new FileReader();
    reader.onload = ev => setEditLogoPreview(ev.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleEditRemoveLogo = () => {
    setEditLogoFile(null);
    setEditLogoPreview(null);
    if (editSettings) setEditSettings({ ...editSettings, logo_url: null });
    if (logoInputRef.current) logoInputRef.current.value = '';
  };

  const handleEditStampChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEditStampFile(file);
    const reader = new FileReader();
    reader.onload = ev => setEditStampPreview(ev.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleEditRemoveStamp = () => {
    setEditStampFile(null);
    setEditStampPreview(null);
    if (editSettings) setEditSettings({ ...editSettings, stamp_url: null });
    if (stampInputRef.current) stampInputRef.current.value = '';
  };

  const handleEditSave = async () => {
    if (!editingCompany || !editSettings) return;
    const invalid = billingSettingsError(editSettings) || vatSettingsFieldsError(editSettings);
    if (invalid) {
      showToast({ type: 'error', message: invalid });
      return;
    }
    setIsEditSaving(true);
    try {
      let logoUrl = editSettings.logo_url;
      if (editLogoFile) {
        logoUrl = await CompanySettingsService.uploadLogo(editLogoFile, editingCompany.id);
        setEditLogoFile(null);
      }
      let stampUrl = editSettings.stamp_url;
      if (editStampFile) {
        stampUrl = await CompanySettingsService.uploadStamp(editStampFile, editingCompany.id);
        setEditStampFile(null);
      }
      await CompanySettingsService.updateCompanySettings(editingCompany.id, {
        ...editSettings,
        ice: normalizeIce(editSettings.ice),
        logo_url: logoUrl,
        stamp_url: stampUrl,
      });
      showToast({ type: 'success', message: 'Paramètres sauvegardés' });
      await loadCompanies();
    } catch (err: any) {
      showToast({ type: 'error', message: err?.message || 'Erreur lors de la sauvegarde' });
    } finally {
      setIsEditSaving(false);
    }
  };

  // ---- DELETE ----
  const handleDelete = async (company: Company) => {
    if (!window.confirm(`Supprimer la société "${company.name}" ?`)) return;
    try {
      await SupabaseCompaniesService.deleteCompany(company.id);
      showToast({ type: 'success', message: 'Société supprimée' });
      await loadCompanies();
    } catch (err: any) {
      showToast({ type: 'error', message: err?.message || 'Erreur lors de la suppression' });
    }
  };

  const createFields: { key: keyof CompanyFormData; label: string; placeholder: string }[] = [
    { key: 'name', label: 'Nom *', placeholder: 'Nom de la société' },
    { key: 'address', label: 'Adresse', placeholder: 'Adresse' },
    { key: 'phone', label: 'Téléphone', placeholder: '05...' },
    { key: 'phone2', label: 'Téléphone 2', placeholder: '06...' },
    { key: 'email', label: 'Email', placeholder: 'email@example.com' },
    { key: 'website', label: 'Site web', placeholder: 'https://...' },
    { key: 'ice', label: 'ICE', placeholder: 'Numéro ICE' },
    { key: 'rc', label: 'RC', placeholder: 'Registre du commerce' },
    { key: 'if_number', label: 'IF', placeholder: 'Identifiant Fiscal' },
    { key: 'payment_terms', label: 'Conditions de paiement', placeholder: '30 jours' },
  ];

  // ---- FULL SETTINGS PANEL ----
  if (editingCompany) {
    const s = editSettings;
    const setS = (patch: Partial<CompanySettings>) =>
      setEditSettings(prev => prev ? { ...prev, ...patch } : prev);
    const setStyle = (patch: Partial<QuoteStyle>) =>
      setS({ quote_style: { ...(s?.quote_style || {} as QuoteStyle), ...patch } });
    const setFields = (patch: Partial<QuoteVisibleFields>) =>
      setS({ quote_visible_fields: { ...(s?.quote_visible_fields || {} as QuoteVisibleFields), ...patch } });
    const setTemplates = (patch: Partial<typeof DEFAULT_SHARE_TEMPLATES>) =>
      setS({ share_templates: { ...(s?.share_templates || DEFAULT_SHARE_TEMPLATES), ...patch } });

    return (
      <div className="max-w-[110rem] mx-auto space-y-4">
        {/* Top bar */}
        <div className="glass rounded-xl shadow-lg p-4 flex items-center justify-between">
          <div className="flex min-w-0 items-center space-x-3">
            <button onClick={() => setEditingCompany(null)} aria-label="Retour" className="p-1.5 touch:p-3 rounded-lg hover:bg-accent text-muted-foreground">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="hidden p-2 bg-primary rounded-lg sm:block" style={{ boxShadow: 'var(--shadow-glow)' }}>
              <Building2 className="h-4 w-4 text-primary-foreground" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-foreground">{editingCompany.name}</h1>
              <p className="text-xs text-muted-foreground">Paramètres de la société</p>
            </div>
          </div>
          <button onClick={handleEditSave} disabled={isEditSaving || isEditLoading}
            className="flex items-center space-x-1.5 px-4 py-2 bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground rounded-lg text-sm transition-colors">
            {isEditSaving ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span>Sauvegarder</span>
          </button>
        </div>

        {isEditLoading || !s ? (
          <div className="glass rounded-xl shadow-lg p-12 text-center">
            <Loader className="h-6 w-6 animate-spin text-primary mx-auto" />
            <p className="text-sm text-muted-foreground mt-3">Chargement...</p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Logo */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                <Image className="h-4 w-4 text-primary" /><span>Logo</span>
              </h2>
              <div className="flex items-start space-x-4">
                <div className="flex-1">
                  <input ref={logoInputRef} type="file" accept="image/*" className="hidden" onChange={handleEditLogoChange} />
                  <button onClick={() => logoInputRef.current?.click()}
                    className="flex items-center space-x-2 px-3 py-1.5 text-sm border border-dashed border-input rounded-lg hover:bg-accent transition-colors">
                    <Upload className="h-3.5 w-3.5" /><span>Choisir un logo</span>
                  </button>
                </div>
                {(editLogoPreview || s.logo_url) && (
                  <div className="flex items-center space-x-2">
                    <img src={editLogoPreview || s.logo_url!} alt="Logo" className="h-12 object-contain rounded border border-border" />
                    <button onClick={handleEditRemoveLogo} className="p-1 text-destructive hover:bg-destructive/10 rounded">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">Taille du logo</label>
                <select value={s.logo_size} onChange={e => setS({ logo_size: e.target.value as any })}
                  className="px-2 py-1 text-sm border border-input rounded-lg bg-background text-foreground">
                  <option value="small">Petit</option>
                  <option value="medium">Moyen</option>
                  <option value="large">Grand</option>
                </select>
              </div>
            </div>

            {/* Stamp */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                <Stamp className="h-4 w-4 text-primary" /><span>Tampon (PNG transparent)</span>
              </h2>
              <div className="flex items-start space-x-4">
                <div className="flex-1">
                  <input ref={stampInputRef} type="file" accept="image/png" className="hidden" onChange={handleEditStampChange} />
                  <button onClick={() => stampInputRef.current?.click()}
                    className="flex items-center space-x-2 px-3 py-1.5 text-sm border border-dashed border-input rounded-lg hover:bg-accent transition-colors">
                    <Upload className="h-3.5 w-3.5" /><span>Choisir un tampon PNG</span>
                  </button>
                </div>
                {(editStampPreview || s.stamp_url) && (
                  <div className="flex items-center space-x-2">
                    <img src={editStampPreview || s.stamp_url!} alt="Tampon" className="h-12 object-contain rounded border border-border bg-[url('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAABmJLR0QA/wD/AP+gvaeTAAAADUlEQVQI12NgYGD4DwABBAEAdkIWlAAAAABJRU5ErkJggg==')] bg-repeat" />
                    <button onClick={handleEditRemoveStamp} className="p-1 text-destructive hover:bg-destructive/10 rounded">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">Taille du tampon</label>
                <select value={s.stamp_size || 'medium'} onChange={e => setS({ stamp_size: e.target.value as any })}
                  className="px-2 py-1 text-sm border border-input rounded-lg bg-background text-foreground">
                  <option value="small">Petit</option>
                  <option value="medium">Moyen</option>
                  <option value="large">Grand</option>
                </select>
              </div>
            </div>

            {/* Infos société */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                <Building2 className="h-4 w-4 text-primary" /><span>Infos société</span>
              </h2>
              <LegalIdsWarning settings={s} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  { key: 'company_name', label: 'Nom', icon: <Building2 className="h-3.5 w-3.5" />, placeholder: 'Nom de la société' },
                  { key: 'address', label: 'Adresse', icon: <FileText className="h-3.5 w-3.5" />, placeholder: 'Adresse' },
                  { key: 'phone', label: 'Téléphone', icon: <Phone className="h-3.5 w-3.5" />, placeholder: '05...' },
                  { key: 'phone2', label: 'Téléphone 2', icon: <Phone className="h-3.5 w-3.5" />, placeholder: '06...' },
                  { key: 'email', label: 'Email', icon: <Mail className="h-3.5 w-3.5" />, placeholder: 'email@example.com' },
                  { key: 'website', label: 'Site web', icon: <Globe className="h-3.5 w-3.5" />, placeholder: 'https://...' },
                  { key: 'ice', label: 'ICE', icon: <Hash className="h-3.5 w-3.5" />, placeholder: 'Numéro ICE' },
                  { key: 'rc', label: 'RC', icon: <Hash className="h-3.5 w-3.5" />, placeholder: 'Registre du commerce' },
                  { key: 'if_number', label: 'IF', icon: <Hash className="h-3.5 w-3.5" />, placeholder: 'Identifiant Fiscal' },
                  { key: 'cnss', label: 'CNSS', icon: <Hash className="h-3.5 w-3.5" />, placeholder: 'CNSS' },
                  { key: 'patente', label: 'TP (Patente)', icon: <Hash className="h-3.5 w-3.5" />, placeholder: 'Taxe professionnelle' },
                ].map(({ key, label, icon, placeholder }) => (
                  <div key={key} className={key === 'address' ? 'sm:col-span-2' : ''}>
                    <label className="block text-xs font-medium text-foreground mb-1 flex items-center space-x-1">
                      {icon}<span>{label}</span>
                    </label>
                    <input type="text" value={(s as any)[key] || ''}
                      onChange={e => setS({ [key]: e.target.value } as any)}
                      className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring"
                      placeholder={placeholder} />
                  </div>
                ))}
              </div>
            </div>

            {/* Paramètres du devis */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                <FileText className="h-4 w-4 text-primary" /><span>Paramètres du devis</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <TvaRateField value={s.tva_rate} onChange={rate => setS({ tva_rate: rate })}
                  className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring" />
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">Validité (jours)</label>
                  <input type="number" min="1" value={s.quote_validity_days}
                    onChange={e => setS({ quote_validity_days: parseInt(e.target.value) || 30 })}
                    className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">Conditions de paiement</label>
                  <input type="text" value={s.payment_terms || ''}
                    onChange={e => setS({ payment_terms: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring"
                    placeholder="60 jours à compter de la date de facture" />
                </div>
                <PaymentDaysField value={s.payment_terms_days} onChange={days => setS({ payment_terms_days: days })}
                  className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring" />
                <VatExemptionField value={s.vat_exemption_text} onChange={text => setS({ vat_exemption_text: text })}
                  className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring" />
                <TaxAttestationField value={s.tax_attestation_date} onChange={day => setS({ tax_attestation_date: day })}
                  available={s.payment_settings_available !== false}
                  className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring" />
                <CashStampDutyField value={s.cash_stamp_duty} onChange={on => setS({ cash_stamp_duty: on })} available={s.payment_settings_available !== false} />
                <VatReturnSettingsFields value={s} onChange={patch => setS(patch)} idPrefix="company-vat" available={s.vat_settings_available !== false}
                  className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring" />
              </div>
            </div>

            {/* Style du devis */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                <Palette className="h-4 w-4 text-primary" /><span>Style du devis</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">Couleur accentuée</label>
                  <div className="flex items-center space-x-2">
                    <input type="color" value={s.quote_style?.accentColor || '#3B82F6'}
                      onChange={e => setStyle({ accentColor: e.target.value })}
                      className="h-8 w-10 rounded border border-input cursor-pointer" />
                    <input type="text" value={s.quote_style?.accentColor || '#3B82F6'}
                      onChange={e => setStyle({ accentColor: e.target.value })}
                      className="flex-1 px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring"
                      placeholder="#3B82F6" />
                  </div>
                  <div className="mt-2 h-2 rounded-full" style={{ backgroundColor: s.quote_style?.accentColor || '#3B82F6' }} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">Police</label>
                  <select value={s.quote_style?.fontFamily || 'helvetica'}
                    onChange={e => setStyle({ fontFamily: e.target.value as any })}
                    className="w-full px-2 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground">
                    <option value="helvetica">Helvetica</option>
                    <option value="times">Times New Roman</option>
                    <option value="courier">Courier</option>
                  </select>
                </div>
              </div>
              <div className="border-t border-border pt-3 mt-1">
                <p className="text-xs font-medium text-foreground mb-1">Modèle de document</p>
                <p className="text-[11px] text-muted-foreground mb-3">Mise en page pour tous les documents (devis, factures, BL, proformas...)</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {TEMPLATE_DEFINITIONS.map(tpl => {
                    const isSelected = (s.quote_style?.template || 'classic') === tpl.id;
                    const color = s.quote_style?.accentColor || '#3B82F6';
                    return (
                      <button
                        key={tpl.id}
                        onClick={() => setStyle({ template: tpl.id })}
                        className={`rounded-xl border-2 p-2 text-left transition-all ${isSelected ? 'border-primary shadow-md' : 'border-border hover:border-primary/40'}`}
                      >
                        <div className="w-full aspect-[3/4] rounded overflow-hidden mb-2 border border-border bg-white">
                          {tpl.preview(color)}
                        </div>
                        <p className="text-xs font-semibold text-foreground">{tpl.name}</p>
                        <p className="text-[10px] text-muted-foreground leading-tight mt-0.5">{tpl.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Champs visibles */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                <Eye className="h-4 w-4 text-primary" /><span>Champs visibles sur le devis</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(Object.keys(FIELD_LABELS) as (keyof QuoteVisibleFields)[]).map(field => (
                  <label key={field} className="flex items-center space-x-2 cursor-pointer">
                    <input type="checkbox"
                      checked={s.quote_visible_fields?.[field] ?? true}
                      onChange={e => setFields({ [field]: e.target.checked })}
                      className="rounded" />
                    <span className="text-xs text-foreground">{FIELD_LABELS[field]}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Templates de partage */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                  <MessageCircle className="h-4 w-4 text-primary" /><span>Templates de partage</span>
                </h2>
                <button onClick={() => setTemplates(DEFAULT_SHARE_TEMPLATES)}
                  className="text-xs text-muted-foreground hover:text-foreground px-2 py-1 rounded hover:bg-accent transition-colors">
                  Réinitialiser
                </button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1 flex items-center space-x-1">
                    <MessageCircle className="h-3.5 w-3.5 text-green-500" /><span>WhatsApp</span>
                  </label>
                  <textarea rows={10} value={s.share_templates?.whatsapp || ''}
                    onChange={e => setTemplates({ whatsapp: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring font-mono resize-y" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1 flex items-center space-x-1">
                    <Send className="h-3.5 w-3.5 text-blue-500" /><span>Objet Email</span>
                  </label>
                  <input type="text" value={s.share_templates?.email_subject || ''}
                    onChange={e => setTemplates({ email_subject: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1 flex items-center space-x-1">
                    <Send className="h-3.5 w-3.5 text-blue-500" /><span>Corps Email</span>
                  </label>
                  <textarea rows={14} value={s.share_templates?.email_body || ''}
                    onChange={e => setTemplates({ email_body: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-background text-foreground focus:ring-2 focus:ring-ring font-mono resize-y" />
                </div>
              </div>
            </div>

            {/* IA Settings */}
            <div className="glass rounded-xl shadow-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center space-x-2">
                <Bot className="h-4 w-4 text-primary" /><span>Assistant IA</span>
              </h2>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Activer le chat IA pour cette société</span>
                <button
                  onClick={() => setEditSettings({ ...editSettings, ai_enabled: !editSettings.ai_enabled })}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${editSettings.ai_enabled ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25' : 'bg-secondary text-muted-foreground hover:bg-accent'}`}
                >
                  {editSettings.ai_enabled ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
                  {editSettings.ai_enabled ? 'Activé' : 'Désactivé'}
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1 flex items-center space-x-1">
                  <Zap className="h-3.5 w-3.5" /><span>Modèle IA</span>
                </label>
                <select
                  value={AI_MODEL_PRESETS.find(m => m.value === editSettings.ai_model) ? editSettings.ai_model : '__custom__'}
                  onChange={e => setEditSettings({ ...editSettings, ai_model: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-secondary text-foreground focus:ring-2 focus:ring-ring"
                >
                  {AI_MODEL_PRESETS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
                {(!AI_MODEL_PRESETS.find(m => m.value === editSettings.ai_model) || editSettings.ai_model === '__custom__') && (
                  <input type="text"
                    value={editSettings.ai_model === '__custom__' ? '' : editSettings.ai_model}
                    onChange={e => setEditSettings({ ...editSettings, ai_model: e.target.value })}
                    placeholder="ex: google/gemini-3.1-flash-lite"
                    className="mt-1.5 w-full px-3 py-1.5 text-sm border border-input rounded-lg bg-secondary text-foreground focus:ring-2 focus:ring-ring"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">Instructions personnalisées (optionnel)</label>
                <textarea rows={4} value={editSettings.ai_system_prompt || ''}
                  onChange={e => setEditSettings({ ...editSettings, ai_system_prompt: e.target.value })}
                  placeholder="Instructions supplémentaires pour l'IA de cette société..."
                  className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-secondary text-foreground focus:ring-2 focus:ring-ring font-mono resize-y" />
              </div>
            </div>

            {/* Bottom save */}
            <div className="flex justify-end pb-4">
              <button onClick={handleEditSave} disabled={isEditSaving}
                className="flex items-center space-x-2 px-6 py-2.5 bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground rounded-lg transition-colors text-sm">
                {isEditSaving ? <Loader className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>Sauvegarder les paramètres</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---- LIST VIEW ----
  return (
    <div className="max-w-[110rem] mx-auto space-y-4">
      <PageHeader
        title="Gestion des sociétés"
        subtitle={`${companies.length} société${companies.length !== 1 ? 's' : ''} · Superadmin`}
        actions={
          <button onClick={() => { setCreateFormData(emptyForm); setShowCreateModal(true); }}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            <Plus className="h-4 w-4" /><span>Nouvelle société</span>
          </button>
        }
      >
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="text" value={searchQuery}
            onChange={e => { setSearchQuery(e.target.value); setCurrentPage(1); }}
            className="w-full rounded-lg border border-input bg-background py-2 pl-9 pr-3 text-sm text-foreground focus:ring-2 focus:ring-ring"
            placeholder="Nom, email, téléphone..." />
        </div>
      </PageHeader>

      {/* Table */}
      <div className="glass rounded-xl shadow-lg overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center">
            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary mx-auto" />
            <p className="text-muted-foreground mt-3 text-sm">Chargement...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center">
            <Building2 className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <h3 className="text-base font-medium text-foreground mb-1">Aucune société</h3>
            <p className="text-muted-foreground text-sm mb-3">
              {searchQuery ? 'Aucun résultat' : 'Créez votre première société'}
            </p>
            {!searchQuery && (
              <button onClick={() => { setCreateFormData(emptyForm); setShowCreateModal(true); }}
                className="px-3 py-1.5 text-sm bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg">
                Ajouter une société
              </button>
            )}
          </div>
        ) : (
          <>
            <ul className="divide-y divide-border md:hidden">
              {currentCompanies.map(company => (
                <li key={company.id} className="flex items-start">
                  <button type="button" onClick={() => openEdit(company)} className="min-w-0 flex-1 px-4 py-3 text-left active:bg-secondary">
                    <span className="block truncate font-medium text-foreground">{company.name}</span>
                    <span className="block truncate text-sm text-muted-foreground">{[company.phone, company.email].filter(Boolean).join(' · ') || 'Coordonnées à compléter'}</span>
                    {company.ice && <span className="block truncate text-xs text-muted-foreground">ICE {company.ice}</span>}
                  </button>
                  <div className="pr-1 pt-1">
                    <RowMenu label={`Actions pour ${company.name}`} items={[
                      { label: 'Modifier', icon: <Edit className="h-4 w-4" />, onSelect: () => openEdit(company) },
                      { label: 'Supprimer', icon: <Trash2 className="h-4 w-4" />, onSelect: () => handleDelete(company), danger: true, separated: true },
                    ]} />
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead className="bg-secondary">
                  <tr>
                    {['Nom', 'Téléphone', 'Email', 'ICE', 'Actions'].map(h => (
                      <th key={h} className="px-3 py-2 text-left text-[11px] font-medium text-muted-foreground uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {currentCompanies.map(company => (
                    <tr key={company.id} className="hover:bg-accent/50">
                      <td className="px-3 py-2.5 text-xs font-medium text-foreground">{company.name}</td>
                      <td className="px-3 py-2.5 text-xs text-foreground">{company.phone || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-foreground">{company.email || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-foreground">{company.ice || '-'}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center space-x-1">
                          <button onClick={() => openEdit(company)}
                            className="p-1 text-primary hover:bg-primary/10 rounded transition-colors" title="Modifier">
                            <Edit className="h-3.5 w-3.5" />
                          </button>
                          <button onClick={() => handleDelete(company)}
                            className="p-1 text-destructive hover:bg-destructive/10 rounded transition-colors" title="Supprimer">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totalPages > 1 && (
              <div className="px-4 py-2.5 border-t border-border flex items-center justify-between">
                <div className="text-xs text-muted-foreground">
                  {startIdx + 1}–{Math.min(startIdx + COMPANIES_PER_PAGE, filtered.length)} sur {filtered.length}
                </div>
                <div className="flex items-center space-x-1.5">
                  <button onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}
                    className="p-1 border border-border rounded hover:bg-accent disabled:opacity-50">
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-2 text-xs text-muted-foreground">{currentPage}/{totalPages}</span>
                  <button onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages}
                    className="p-1 border border-border rounded hover:bg-accent disabled:opacity-50">
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="glass rounded-xl shadow-2xl w-full max-w-lg p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground">Nouvelle Société</h2>
              <button onClick={() => setShowCreateModal(false)} className="p-1 hover:bg-accent rounded-lg">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {createFields.map(({ key, label, placeholder }) => (
                <div key={key} className={key === 'name' || key === 'address' ? 'sm:col-span-2' : ''}>
                  <label className="block text-xs font-medium text-foreground mb-1">{label}</label>
                  <input type="text" value={createFormData[key]}
                    onChange={e => setCreateFormData(prev => ({ ...prev, [key]: e.target.value }))}
                    className="w-full px-3 py-1.5 text-sm border border-input rounded-lg focus:ring-2 focus:ring-ring bg-background text-foreground"
                    placeholder={placeholder} />
                </div>
              ))}
            </div>
            <div className="flex space-x-2">
              <button onClick={() => setShowCreateModal(false)}
                className="flex-1 px-3 py-1.5 text-sm border border-input rounded-lg hover:bg-accent text-foreground">
                Annuler
              </button>
              <button onClick={handleCreate} disabled={isCreating}
                className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-1.5 text-sm bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg disabled:opacity-50">
                {isCreating ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>Créer</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
