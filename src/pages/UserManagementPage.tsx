// @ts-nocheck
import React, { useState, useEffect, useCallback } from 'react';
import {
  Users, Plus, Edit, Trash2, Shield, User, Eye, EyeOff,
  Save, X, AlertCircle, Search, UserCheck, UserX, MapPin, DollarSign, Building2, Star, Calculator, GitBranch, AlertTriangle
} from 'lucide-react';
import { AppUser, AppUserRole, CreateAppUserRequest, UpdateAppUserRequest, Company } from '../types';
import { SupabaseUsersService } from '../utils/supabaseUsers';
import { SupabaseCompaniesService } from '../utils/supabaseCompanies';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../hooks/useAuth';
import { useAppContext } from '../context/AppContext';
import { PageHeader } from '../components/PageHeader';
import { StatusPill } from '../components/lists/StatusPill';
import { btnPrimary, btnSecondary, checkbox, EmptyState, field, fieldAuto, iconBtn, iconBtnDanger, LoadingState, panel, td, th, theadRow } from '../components/backoffice/BackOfficeUi';

const ROLE_OPTIONS: { value: AppUserRole; label: string; description: string }[] = [
  { value: 'super_admin',  label: 'Super Admin',       description: 'Contrôle total — toutes sociétés, gestion utilisateurs' },
  { value: 'admin',        label: 'Admin Société',      description: 'Gère paramètres, clients et devis de sa société' },
  { value: 'manager',      label: 'Manager',            description: 'Crée des devis, peut avoir accès multi-société' },
  { value: 'facturation',  label: 'Facturation',        description: 'Accès à tous les documents de toutes les sociétés (devis → facture)' },
  { value: 'compta',       label: 'Comptabilité',       description: 'Futur rôle comptable — accès limité pour l\'instant (coming soon)' },
  { value: 'senior_sales', label: 'Senior Commercial',  description: 'Crée et modifie tous les devis de sa société' },
  { value: 'junior_sales', label: 'Junior Commercial',  description: 'Crée des devis, ne peut modifier que les siens' },
];

function roleToLegacyFlags(role: AppUserRole) {
  return {
    is_superadmin: role === 'super_admin',
    is_admin: role === 'super_admin' || role === 'admin',
    is_compta: role === 'compta',
  };
}

interface UserFormData {
  username: string;
  pin: string;
  new_role: AppUserRole;
  cross_branch_read: boolean;
  is_admin: boolean;
  is_superadmin: boolean;
  is_compta: boolean;
  company_id: string;
  can_create_quote: boolean;
  can_edit_products: boolean;
  can_use_planner: boolean;
  allowed_stock_locations: string[];
  allowed_brands: string[];
  price_display_type: string;
  custom_seller_name: string;
  phone: string;
  tasks_role: '' | 'sales' | 'technician' | 'driver';
  tasks_only: boolean;
}

const initialFormData: UserFormData = {
  username: '',
  pin: '',
  new_role: 'senior_sales',
  cross_branch_read: false,
  is_admin: false,
  is_superadmin: false,
  is_compta: false,
  company_id: '',
  can_create_quote: true,
  can_edit_products: false,
  can_use_planner: false,
  allowed_stock_locations: [],
  allowed_brands: [],
  price_display_type: 'normal',
  custom_seller_name: '',
  phone: '',
  tasks_role: '',
  tasks_only: false
};

// These roles can always edit products; the per-user option is for everyone else.
const ROLES_EDITING_PRODUCTS: AppUserRole[] = ['super_admin', 'admin', 'manager'];

export default function UserManagementPage() {
  const { showToast } = useToast();
  const { isSuperAdmin, authReady } = useAuth();
  const { state } = useAppContext();

  // Compute average price ratios from catalogue for the price type hints
  const priceRatios = React.useMemo(() => {
    const products = state.products.filter(p => p.price > 0 && p.buyprice > 0 && p.reseller_price > 0);
    if (products.length === 0) return null;
    const avgResellerRatio = products.reduce((s, p) => s + p.reseller_price / p.price, 0) / products.length;
    const avgBuyRatio = products.reduce((s, p) => s + p.buyprice / p.price, 0) / products.length;
    return {
      reseller: Math.round((1 - avgResellerRatio) * 100),
      buy: Math.round((1 - avgBuyRatio) * 100),
    };
  }, [state.products]);

  const [users, setUsers] = useState<AppUser[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [availableStockLocations, setAvailableStockLocations] = useState<string[]>([]);
  const [availableBrands, setAvailableBrands] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // False when who may use the planner could not be read: the option is then not offered.
  const [plannerReady, setPlannerReady] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [formData, setFormData] = useState<UserFormData>(initialFormData);
  const [showPin, setShowPin] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterRole, setFilterRole] = useState<'all' | AppUserRole>('all');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [usersData, companiesData, locationsData, brandsData, plannerIds] = await Promise.all([
        SupabaseUsersService.getAllUsers(),
        SupabaseCompaniesService.getAllCompanies(),
        SupabaseUsersService.getAvailableStockLocations(),
        SupabaseUsersService.getAvailableBrands(),
        SupabaseUsersService.getPlannerUserIds(),
      ]);
      setPlannerReady(!!plannerIds);
      setUsers(usersData.map(user => ({ ...user, can_use_planner: !!plannerIds?.includes(user.id) })));
      setCompanies(companiesData);
      setAvailableStockLocations(locationsData);
      setAvailableBrands(brandsData);
    } catch (error) {
      showToast({ type: 'error', title: 'Erreur', message: 'Impossible de charger les données utilisateurs' });
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleInputChange = (field: keyof UserFormData, value: any) => {
    setFormData(prev => {
      const next = { ...prev, [field]: value };
      // When new_role changes, sync legacy boolean flags for backward compat
      if (field === 'new_role') {
        Object.assign(next, roleToLegacyFlags(value as AppUserRole));
        // Roles that cannot create quotes
        if (['super_admin', 'compta'].includes(value)) next.can_create_quote = false;
        // Non-manager: clear cross_branch_read
        if (value !== 'manager') next.cross_branch_read = false;
      }
      // Tasks-only account: no main-app access; force a field tasks_role.
      if (field === 'tasks_only') {
        if (value === true) {
          next.can_create_quote = false;
          if (next.tasks_role !== 'technician' && next.tasks_role !== 'driver') next.tasks_role = 'technician';
        }
      }
      return next;
    });
    setValidationErrors([]);
  };

  const handleStockLocationToggle = (location: string) => {
    setFormData(prev => ({
      ...prev,
      allowed_stock_locations: prev.allowed_stock_locations.includes(location)
        ? prev.allowed_stock_locations.filter(l => l !== location)
        : [...prev.allowed_stock_locations, location]
    }));
  };

  const handleBrandToggle = (brand: string) => {
    setFormData(prev => ({
      ...prev,
      allowed_brands: prev.allowed_brands.includes(brand)
        ? prev.allowed_brands.filter(b => b !== brand)
        : [...prev.allowed_brands, brand]
    }));
  };

  const validateForm = (): boolean => {
    const errors = SupabaseUsersService.validateUserData(formData);
    if (!editingUser && !formData.pin) errors.push('Le PIN est requis');
    setValidationErrors(errors);
    return errors.length === 0;
  };

  const handleCreateUser = async () => {
    if (!validateForm()) return;
    setIsSubmitting(true);
    try {
      const isAvailable = await SupabaseUsersService.isUsernameAvailable(formData.username);
      if (!isAvailable) { setValidationErrors(["Ce nom d'utilisateur est déjà pris"]); return; }

      const userData: CreateAppUserRequest = {
        username: formData.username.trim(),
        pin: formData.pin,
        // Tasks-only accounts carry no main-app role (avoids the new_role enum).
        new_role: formData.tasks_only ? null : formData.new_role,
        cross_branch_read: formData.tasks_only ? false : formData.cross_branch_read,
        is_admin: formData.tasks_only ? false : (formData.is_superadmin ? true : formData.is_admin),
        is_superadmin: formData.tasks_only ? false : formData.is_superadmin,
        is_compta: formData.tasks_only ? false : formData.is_compta,
        company_id: formData.company_id || undefined,
        can_create_quote: formData.tasks_only ? false : formData.can_create_quote,
        allowed_stock_locations: formData.allowed_stock_locations,
        allowed_brands: formData.allowed_brands,
        price_display_type: formData.price_display_type,
        custom_seller_name: formData.custom_seller_name.trim(),
        phone: formData.phone.trim(),
        tasks_role: formData.tasks_only ? (formData.tasks_role || 'technician') : (formData.tasks_role || null),
        tasks_only: formData.tasks_only,
        can_edit_products: !formData.tasks_only && formData.can_edit_products,
        can_use_planner: !formData.tasks_only && formData.can_use_planner,
      };

      await SupabaseUsersService.createUser(userData);
      showToast({ type: 'success', title: 'Utilisateur créé', message: `${formData.username} créé avec succès` });
      setShowCreateModal(false);
      setFormData(initialFormData);
      await loadData();
    } catch (error) {
      showToast({ type: 'error', title: 'Erreur', message: error instanceof Error ? error.message : 'Impossible de créer l\'utilisateur' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditUser = (user: AppUser) => {
    setEditingUser(user);
    const detectedRole: AppUserRole = user.new_role ||
      (user.is_superadmin ? 'super_admin' : user.is_admin ? 'admin' : user.is_compta ? 'compta' : 'senior_sales');
    setFormData({
      username: user.username,
      pin: '',
      new_role: detectedRole,
      cross_branch_read: user.cross_branch_read || false,
      is_admin: user.is_admin,
      is_superadmin: user.is_superadmin || false,
      is_compta: user.is_compta || false,
      company_id: user.company_id || '',
      can_create_quote: user.can_create_quote,
      can_edit_products: user.can_edit_products === true,
      can_use_planner: user.can_use_planner === true,
      allowed_stock_locations: user.allowed_stock_locations,
      allowed_brands: user.allowed_brands || [],
      price_display_type: user.price_display_type,
      custom_seller_name: user.custom_seller_name || '',
      phone: user.phone || '',
      tasks_role: (user.tasks_role as '' | 'sales' | 'technician' | 'driver') || '',
      tasks_only: user.tasks_only || false
    });
  };

  const handleUpdateUser = async () => {
    if (!editingUser) return;
    // For edit, PIN is optional — only validate if provided
    const errors: string[] = [];
    if (!formData.username || formData.username.trim().length < 3) errors.push('Le nom doit faire 3+ caractères');
    if (formData.pin && !/^\d{6}$/.test(formData.pin)) errors.push('Le PIN doit être 6 chiffres');
    if (errors.length) { setValidationErrors(errors); return; }

    setIsSubmitting(true);
    try {
      if (formData.username !== editingUser.username) {
        const isAvailable = await SupabaseUsersService.isUsernameAvailable(formData.username, editingUser.id);
        if (!isAvailable) { setValidationErrors(["Ce nom d'utilisateur est déjà pris"]); return; }
      }

      const updates: UpdateAppUserRequest = {
        username: formData.username.trim(),
        new_role: formData.tasks_only ? null : formData.new_role,
        cross_branch_read: formData.tasks_only ? false : formData.cross_branch_read,
        is_admin: formData.tasks_only ? false : (formData.is_superadmin ? true : formData.is_admin),
        is_superadmin: formData.tasks_only ? false : formData.is_superadmin,
        is_compta: formData.tasks_only ? false : formData.is_compta,
        company_id: formData.company_id || undefined,
        can_create_quote: formData.tasks_only ? false : formData.can_create_quote,
        allowed_stock_locations: formData.allowed_stock_locations,
        allowed_brands: formData.allowed_brands,
        price_display_type: formData.price_display_type,
        custom_seller_name: formData.custom_seller_name.trim(),
        phone: formData.phone.trim(),
        tasks_role: formData.tasks_only ? (formData.tasks_role || 'technician') : (formData.tasks_role || null),
        tasks_only: formData.tasks_only
      };
      if (formData.pin) updates.pin = formData.pin;
      // Only written when changed, so editing users keeps working on a
      // database that has not run the can_edit_products migration yet.
      const canEditProducts = !formData.tasks_only && formData.can_edit_products;
      if (canEditProducts !== (editingUser.can_edit_products === true)) updates.can_edit_products = canEditProducts;
      const canUsePlanner = !formData.tasks_only && formData.can_use_planner;
      if (plannerReady && canUsePlanner !== (editingUser.can_use_planner === true)) updates.can_use_planner = canUsePlanner;

      await SupabaseUsersService.updateUser(editingUser.id, updates);
      showToast({ type: 'success', title: 'Utilisateur modifié', message: `${formData.username} mis à jour` });
      setEditingUser(null);
      setFormData(initialFormData);
      await loadData();
    } catch (error) {
      showToast({ type: 'error', title: 'Erreur', message: error instanceof Error ? error.message : 'Impossible de modifier l\'utilisateur' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteUser = async (user: AppUser) => {
    if (!window.confirm(`Supprimer l'utilisateur "${user.username}" ? Cette action est irréversible.`)) return;
    try {
      await SupabaseUsersService.deleteUser(user.id);
      showToast({ type: 'success', message: `${user.username} supprimé` });
      await loadData();
    } catch (error) {
      showToast({ type: 'error', message: error instanceof Error ? error.message : 'Impossible de supprimer l\'utilisateur' });
    }
  };

  const closeModal = () => {
    setShowCreateModal(false);
    setEditingUser(null);
    setFormData(initialFormData);
    setValidationErrors([]);
    setShowPin(false);
  };

  const getCompanyName = (companyId?: string) => {
    if (!companyId) return null;
    return companies.find(c => c.id === companyId)?.name || null;
  };

  const getRoleBadge = (user: AppUser) => {
    if (user.tasks_only) {
      return user.tasks_role === 'driver'
        ? { label: 'Livreur',    icon: User, cls: 'bg-amber-500/10 text-amber-800 ring-amber-600/20 dark:text-amber-300' }
        : { label: 'Technicien', icon: User, cls: 'bg-primary/10 text-primary ring-primary/20' };
    }
    const role = user.new_role ||
      (user.is_superadmin ? 'super_admin' : user.is_admin ? 'admin' : user.is_compta ? 'compta' : null);
    switch (role) {
      case 'super_admin':  return { label: 'Super Admin',    icon: Star,       cls: 'bg-amber-500/10 text-amber-800 ring-amber-600/20 dark:text-amber-300' };
      case 'admin':        return { label: 'Admin',           icon: Shield,     cls: 'bg-primary/10 text-primary ring-primary/20' };
      case 'manager':      return { label: 'Manager',         icon: GitBranch,  cls: 'bg-orange-500/10 text-orange-800 ring-orange-600/20 dark:text-orange-300' };
      case 'facturation':  return { label: 'Facturation',     icon: DollarSign, cls: 'bg-emerald-500/10 text-emerald-800 ring-emerald-600/20 dark:text-emerald-300' };
      case 'compta':       return { label: 'Compta',          icon: Calculator, cls: 'bg-sky-500/10 text-sky-800 ring-sky-600/20 dark:text-sky-300' };
      case 'senior_sales': return { label: 'Sr. Commercial',  icon: UserCheck,  cls: 'bg-blue-500/10 text-blue-800 ring-blue-600/20 dark:text-blue-300' };
      case 'junior_sales': return { label: 'Jr. Commercial',  icon: User,       cls: 'bg-sky-500/10 text-sky-800 ring-sky-600/20 dark:text-sky-300' };
      default:            return { label: 'Commercial', icon: User, cls: 'bg-blue-500/10 text-blue-800 ring-blue-600/20 dark:text-blue-300' };
    }
  };

  const getUserRole = (user: AppUser): AppUserRole | 'tasks' =>
    user.tasks_only ? 'tasks' :
    (user.new_role || (user.is_superadmin ? 'super_admin' : user.is_admin ? 'admin' : user.is_compta ? 'compta' : 'senior_sales'));

  const filteredUsers = users.filter(user => {
    const matchesSearch = user.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user.custom_seller_name || '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesRole = filterRole === 'all' || getUserRole(user) === filterRole;
    return matchesSearch && matchesRole;
  });

  const getPriceTypeLabel = (type: string) => ({ normal: 'Prix Normal', reseller: 'Revendeur', buy: "Prix d'Achat", calculated: 'Calculé' }[type] || type);

  if (!authReady) return null;

  if (!isSuperAdmin) {
    return (
      <div className="mx-auto max-w-[110rem]">
        <div className={panel}>
          <EmptyState icon={Shield} title={<span className="text-base font-semibold">Accès restreint</span>} hint="La gestion des utilisateurs est réservée au Superadmin." />
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <LoadingState label="Chargement..." />;
  }

  const fieldCls = field;
  const labelCls = 'mb-1.5 block text-xs font-semibold text-foreground';
  const hintCls = 'mt-1 text-xs text-muted-foreground';
  const sectionTitle = 'mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground';
  const optionRow = 'flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-secondary/40';
  const rolePill = (role: { label: string; icon: typeof User; cls: string }) => {
    const RoleIcon = role.icon;
    return (
      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${role.cls}`}>
        <RoleIcon className="h-3 w-3" /><span>{role.label}</span>
      </span>
    );
  };
  const quotePill = (user: AppUser) => user.can_create_quote
    ? <StatusPill tone="success" icon={<UserCheck className="h-3 w-3" />}>Oui</StatusPill>
    : <StatusPill tone="danger" icon={<UserX className="h-3 w-3" />}>Non</StatusPill>;
  const rowActions = (user: AppUser) => (
    <>
      <button onClick={() => handleEditUser(user)} className={iconBtn} title="Modifier" aria-label={`Modifier ${user.username}`}><Edit className="h-4 w-4" /></button>
      <button onClick={() => handleDeleteUser(user)} className={iconBtnDanger} title="Supprimer" aria-label={`Supprimer ${user.username}`}><Trash2 className="h-4 w-4" /></button>
    </>
  );

  return (
    <div className="mx-auto max-w-[110rem]">
      <PageHeader
        title="Gestion Utilisateurs"
        subtitle={`${users.length} utilisateur${users.length !== 1 ? 's' : ''} · Superadmin`}
        actions={
          <button onClick={() => setShowCreateModal(true)} className={btnPrimary}>
            <Plus className="h-4 w-4" /><span>Nouveau</span>
          </button>
        }
      >
        <div className="space-y-3">
          {/* Stats pills */}
          <div className="flex flex-wrap gap-2">
            {[
              { label: 'Total', value: users.length, cls: 'bg-card text-foreground ring-border' },
              { label: 'Super Admins', value: users.filter(u => getUserRole(u) === 'super_admin').length, cls: 'bg-amber-500/10 text-amber-800 ring-amber-600/20 dark:text-amber-300' },
              { label: 'Admins', value: users.filter(u => getUserRole(u) === 'admin').length, cls: 'bg-primary/10 text-primary ring-primary/20' },
              { label: 'Managers', value: users.filter(u => getUserRole(u) === 'manager').length, cls: 'bg-orange-500/10 text-orange-800 ring-orange-600/20 dark:text-orange-300' },
              { label: 'Facturation', value: users.filter(u => getUserRole(u) === 'facturation').length, cls: 'bg-emerald-500/10 text-emerald-800 ring-emerald-600/20 dark:text-emerald-300' },
              { label: 'Compta', value: users.filter(u => getUserRole(u) === 'compta').length, cls: 'bg-sky-500/10 text-sky-800 ring-sky-600/20 dark:text-sky-300' },
              { label: 'Commerciaux', value: users.filter(u => ['senior_sales','junior_sales'].includes(getUserRole(u))).length, cls: 'bg-blue-500/10 text-blue-800 ring-blue-600/20 dark:text-blue-300' },
            ].map(({ label, value, cls }) => (
              <span key={label} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${cls}`}><span className="font-bold tabular-nums">{value}</span> {label}</span>
            ))}
          </div>

          {/* Filters */}
          <div className={`${panel} flex flex-col gap-2 p-3 sm:flex-row`}>
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} aria-label="Rechercher un utilisateur"
                className={`${fieldCls} pl-9`} placeholder="Rechercher..." />
            </div>
            <select value={filterRole} onChange={e => setFilterRole(e.target.value as any)} aria-label="Rôle"
              className={`${fieldAuto} w-full sm:w-auto`}>
              <option value="all">Tous les rôles</option>
              <option value="super_admin">Super Admin</option>
              <option value="admin">Admin</option>
              <option value="manager">Manager</option>
              <option value="facturation">Facturation</option>
              <option value="compta">Compta</option>
              <option value="senior_sales">Sr. Commercial</option>
              <option value="junior_sales">Jr. Commercial</option>
            </select>
          </div>
        </div>
      </PageHeader>

      {/* Users Table */}
      <div className={`${panel} overflow-hidden`}>
        {filteredUsers.length === 0 ? (
          <EmptyState icon={Users} title={users.length === 0 ? 'Aucun utilisateur' : 'Aucun résultat'} />
        ) : (
          <>
            <ul className="divide-y divide-border md:hidden">
              {filteredUsers.map(user => {
                const role = getRoleBadge(user);
                const RoleIcon = role.icon;
                const companyName = getCompanyName(user.company_id);
                return (
                  <li key={user.id} className="flex items-start gap-3 px-4 py-3">
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-1 ring-inset ${role.cls}`}><RoleIcon className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{user.username}</p>
                      {user.custom_seller_name && <p className="truncate text-xs text-muted-foreground">{user.custom_seller_name}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {rolePill(role)}
                        {quotePill(user)}
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground">{companyName || '—'} · {getPriceTypeLabel(user.price_display_type)}</p>
                    </div>
                    <div className="-mr-2 flex shrink-0 flex-col">{rowActions(user)}</div>
                  </li>
                );
              })}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className={theadRow}>
                    {['Utilisateur', 'Rôle', 'Société', 'Devis', 'Prix'].map(h => (
                      <th key={h} className={th}>{h}</th>
                    ))}
                    <th className={`${th} w-24`}><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredUsers.map(user => {
                    const role = getRoleBadge(user);
                    const RoleIcon = role.icon;
                    const companyName = getCompanyName(user.company_id);
                    return (
                      <tr key={user.id} className="hover:bg-secondary/40">
                        <td className={td}>
                          <div className="flex items-center gap-3">
                            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 ring-inset ${role.cls}`}>
                              <RoleIcon className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="font-medium text-foreground">{user.username}</div>
                              {user.custom_seller_name && <div className="text-xs text-muted-foreground">{user.custom_seller_name}</div>}
                            </div>
                          </div>
                        </td>
                        <td className={td}>{rolePill(role)}</td>
                        <td className={td}>
                          {companyName ? (
                            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                              <Building2 className="h-3.5 w-3.5" /><span>{companyName}</span>
                            </span>
                          ) : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className={td}>{quotePill(user)}</td>
                        <td className={`${td} text-muted-foreground`}>{getPriceTypeLabel(user.price_display_type)}</td>
                        <td className={`${td} py-1.5`}>
                          <div className="flex items-center justify-end gap-0.5">{rowActions(user)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Create/Edit Modal */}
      {(showCreateModal || editingUser) && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:rounded-xl" role="dialog" aria-modal="true" aria-labelledby="user-modal-title">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 id="user-modal-title" className="text-base font-semibold text-foreground">
                {editingUser ? `Modifier — ${editingUser.username}` : 'Nouvel Utilisateur'}
              </h2>
              <button onClick={closeModal} className={iconBtn} aria-label="Fermer"><X className="h-4 w-4" /></button>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto p-5">
              {validationErrors.length > 0 && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3">
                  <div className="mb-1 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 text-destructive" />
                    <span className="text-sm font-medium text-destructive">Erreurs de validation</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-6 text-xs text-destructive">
                    {validationErrors.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </div>
              )}

              {/* Username + PIN */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="um-username">Identifiant de connexion *</label>
                  <input id="um-username" type="text" value={formData.username} onChange={e => handleInputChange('username', e.target.value)}
                    className={fieldCls} placeholder="ex: ahmed_vente" />
                </div>
                <div>
                  <label className={labelCls} htmlFor="um-pin">
                    PIN (6 chiffres){editingUser ? ' — laisser vide pour ne pas changer' : ' *'}
                  </label>
                  <div className="relative">
                    <input id="um-pin" type={showPin ? 'text' : 'password'} value={formData.pin} onChange={e => handleInputChange('pin', e.target.value)}
                      className={`${fieldCls} pr-10 tracking-widest`} placeholder="123456" maxLength={6} />
                    <button type="button" onClick={() => setShowPin(v => !v)} aria-label={showPin ? 'Masquer le PIN' : 'Afficher le PIN'} className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground">
                      {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Role */}
              <div>
                <h3 className={sectionTitle}>Rôle et accès</h3>
                <div className="space-y-3">
                  {/* Tasks-only account toggle */}
                  <label className={`${optionRow} bg-secondary/40`}>
                    <input
                      type="checkbox"
                      checked={formData.tasks_only}
                      onChange={e => handleInputChange('tasks_only', e.target.checked)}
                      className={`mt-0.5 ${checkbox}`}
                    />
                    <span>
                      <span className="block text-sm font-medium text-foreground">Compte Tâches uniquement (terrain)</span>
                      <span className="block text-xs text-muted-foreground">Technicien ou livreur — accès limité à l'app Tâches, aucun accès au catalogue/devis/compta.</span>
                    </span>
                  </label>

                  {formData.tasks_only ? (
                    /* Field-staff type picker */
                    <div>
                      <label className={labelCls} htmlFor="um-tasks-type">Type de compte terrain</label>
                      <select id="um-tasks-type" value={formData.tasks_role || 'technician'} onChange={e => handleInputChange('tasks_role', e.target.value)}
                        className={fieldCls}>
                        <option value="technician">Technicien — exécute ses interventions</option>
                        <option value="driver">Livreur — livraisons + partage du suivi GPS</option>
                      </select>
                    </div>
                  ) : (
                  /* Role selector */
                  <div>
                    <label className={labelCls} htmlFor="um-role">Rôle</label>
                    <select id="um-role" value={formData.new_role} onChange={e => handleInputChange('new_role', e.target.value as AppUserRole)}
                      className={fieldCls}>
                      {ROLE_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                    <p className={hintCls}>
                      {ROLE_OPTIONS.find(o => o.value === formData.new_role)?.description}
                    </p>
                  </div>
                  )}

                  {/* cross_branch_read — only for manager */}
                  {formData.new_role === 'manager' && (
                    <label className={optionRow}>
                      <input type="checkbox" checked={formData.cross_branch_read}
                        onChange={e => handleInputChange('cross_branch_read', e.target.checked)}
                        className={`mt-0.5 ${checkbox}`} />
                      <div>
                        <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                          <GitBranch className="h-4 w-4 text-orange-500" /><span>Accès multi-société</span>
                        </span>
                        <p className="text-xs text-muted-foreground">Ce manager peut voir les données de toutes les sociétés</p>
                      </div>
                    </label>
                  )}

                  {/* can_create_quote — hidden for super_admin, compta and field staff */}
                  {!formData.tasks_only && !['super_admin', 'compta'].includes(formData.new_role) && (
                    <label className={optionRow}>
                      <input type="checkbox" checked={formData.can_create_quote}
                        onChange={e => handleInputChange('can_create_quote', e.target.checked)} className={`mt-0.5 ${checkbox}`} />
                      <div>
                        <span className="text-sm font-medium text-foreground">Peut créer des devis</span>
                        <p className="text-xs text-muted-foreground">Accès au panier et à la création de devis</p>
                      </div>
                    </label>
                  )}

                  {!formData.tasks_only && (
                    <label className={`flex items-start gap-3 rounded-lg border border-border p-3 ${ROLES_EDITING_PRODUCTS.includes(formData.new_role) ? 'opacity-70' : 'cursor-pointer hover:bg-secondary/40'}`}>
                      <input type="checkbox"
                        checked={ROLES_EDITING_PRODUCTS.includes(formData.new_role) || formData.can_edit_products}
                        disabled={ROLES_EDITING_PRODUCTS.includes(formData.new_role)}
                        onChange={e => handleInputChange('can_edit_products', e.target.checked)} className={`mt-0.5 ${checkbox}`} />
                      <div>
                        <span className="text-sm font-medium text-foreground">Peut modifier les produits</span>
                        <p className="text-xs text-muted-foreground">
                          {ROLES_EDITING_PRODUCTS.includes(formData.new_role)
                            ? 'Toujours autorisé pour ce rôle'
                            : 'Nom, prix, fournisseur, type kiosque, secteurs et images des produits'}
                        </p>
                      </div>
                    </label>
                  )}

                  {!formData.tasks_only && plannerReady && (
                    <label className={`flex items-start gap-3 rounded-lg border border-border p-3 ${formData.is_superadmin ? 'opacity-70' : 'cursor-pointer hover:bg-secondary/40'}`}>
                      <input type="checkbox" checked={formData.is_superadmin || formData.can_use_planner} disabled={formData.is_superadmin}
                        onChange={e => handleInputChange('can_use_planner', e.target.checked)} className={`mt-0.5 ${checkbox}`} />
                      <div>
                        <span className="text-sm font-medium text-foreground">Peut utiliser le planificateur de cuisine</span>
                        <p className="text-xs text-muted-foreground">
                          {formData.is_superadmin ? 'Toujours autorisé pour ce rôle' : 'Dessine les plans des clients au nom de sa société. Sans cet accès, le menu « Plans de cuisine » n’apparaît pas.'}
                        </p>
                      </div>
                    </label>
                  )}
                </div>
              </div>

              {/* Company + Seller name */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {!formData.tasks_only && (
                  <div>
                    <label className={labelCls} htmlFor="um-company">Société</label>
                    <select id="um-company" value={formData.company_id} onChange={e => handleInputChange('company_id', e.target.value)}
                      className={fieldCls}>
                      <option value="">— Aucune —</option>
                      {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className={labelCls} htmlFor="um-name">
                    {formData.tasks_only ? 'Nom complet' : 'Nom affiché (login + devis)'}
                  </label>
                  <input id="um-name" type="text" value={formData.custom_seller_name} onChange={e => handleInputChange('custom_seller_name', e.target.value)}
                    className={fieldCls}
                    placeholder={formData.tasks_only ? 'ex: Omar Fassi' : 'ex: Ahmed — Commercial Casablanca'} />
                </div>
              </div>

              {/* Phone */}
              <div>
                <label className={labelCls} htmlFor="um-phone">
                  {formData.tasks_only ? 'Téléphone' : 'Téléphone (WhatsApp)'}
                </label>
                <input id="um-phone" type="tel" value={formData.phone} onChange={e => handleInputChange('phone', e.target.value)}
                  className={fieldCls} placeholder="ex: 0661234567" />
                <p className={hintCls}>
                  {formData.tasks_only ? 'Numéro de contact du technicien / livreur.' : 'Utilisé pour le partage WhatsApp vers le commercial.'}
                </p>
              </div>

              {/* Tasks / Delivery module access — add-on for main-app users.
                  Hidden for standalone Tasks-only accounts (the type picker sets it). */}
              {!formData.tasks_only && (
              <div>
                <label className={labelCls} htmlFor="um-tasks-access">Accès Tâches / Livraison</label>
                <select
                  id="um-tasks-access"
                  value={formData.is_superadmin ? 'super_admin' : formData.tasks_role}
                  disabled={formData.is_superadmin}
                  onChange={e => handleInputChange('tasks_role', e.target.value)}
                  className={fieldCls}
                >
                  <option value="">Aucun accès</option>
                  <option value="sales">Commercial — crée et assigne les tâches</option>
                  <option value="technician">Technicien — exécute ses interventions</option>
                  <option value="driver">Livreur — exécute et partage le suivi GPS</option>
                </select>
                {formData.is_superadmin
                  ? <p className={hintCls}>Le super admin a automatiquement un accès complet (tableau de bord inclus).</p>
                  : <p className={hintCls}>« Aucun accès » masque entièrement la section Tâches / Livraison pour cet utilisateur.</p>}
              </div>
              )}

              {/* Price type */}
              {!formData.tasks_only && (
              <div>
                <label className={labelCls} htmlFor="um-price">Type de prix affiché</label>
                <select id="um-price" value={formData.price_display_type} onChange={e => handleInputChange('price_display_type', e.target.value)}
                  className={fieldCls}>
                  <option value="normal">Prix Normal — prix de vente catalogue (100%)</option>
                  <option value="reseller">Prix Revendeur{priceRatios ? ` — -${priceRatios.reseller}% du prix normal` : ' — prix remisé partenaire'}</option>
                  <option value="buy">Prix d'Achat{priceRatios ? ` — -${priceRatios.buy}% du prix normal` : ' — coût de revient'}</option>
                  <option value="calculated">Prix Calculé — prix achat + % marge saisie</option>
                </select>
                {formData.price_display_type === 'normal' && <p className={hintCls}>Prix TTC catalogue — utilisé pour les devis client standard.</p>}
                {formData.price_display_type === 'reseller' && <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />Prix remisé pour revendeurs{priceRatios ? ` (≈ -${priceRatios.reseller}% vs prix normal)` : ''} — TTC catalogue.</p>}
                {formData.price_display_type === 'buy' && <p className="mt-1 flex items-start gap-1.5 text-xs text-orange-700 dark:text-orange-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />Prix coûtant{priceRatios ? ` (≈ -${priceRatios.buy}% vs prix normal)` : ''} — usage interne, marge nulle si facturé tel quel.</p>}
                {formData.price_display_type === 'calculated' && <p className="mt-1 text-xs text-blue-700 dark:text-blue-300">Prix d'achat + % marge défini ligne par ligne dans le devis.</p>}
              </div>
              )}

              {/* Brand restrictions */}
              {!formData.tasks_only && availableBrands.length > 0 && (
                <div>
                  <p className={labelCls}>Marques autorisées</p>
                  <p className="mb-2 text-xs text-muted-foreground">Vide = toutes les marques</p>
                  <div className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto rounded-lg border border-input p-2 md:grid-cols-3">
                    {availableBrands.map(brand => (
                      <label key={brand} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1.5 hover:bg-secondary/60">
                        <input type="checkbox" checked={formData.allowed_brands.includes(brand)} onChange={() => handleBrandToggle(brand)} className={checkbox} />
                        <span className="truncate text-sm text-foreground">{brand}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Stock location restrictions */}
              {!formData.tasks_only && availableStockLocations.length > 0 && (
                <div>
                  <p className={labelCls}>Emplacements de stock autorisés</p>
                  <p className="mb-2 text-xs text-muted-foreground">Vide = tous les emplacements</p>
                  <div className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto rounded-lg border border-input p-2 md:grid-cols-3">
                    {availableStockLocations.map(location => (
                      <label key={location} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1.5 hover:bg-secondary/60">
                        <input type="checkbox" checked={formData.allowed_stock_locations.includes(location)} onChange={() => handleStockLocationToggle(location)} className={checkbox} />
                        <span className="truncate text-sm capitalize text-foreground">{location.replace(/_/g, ' ')}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex gap-2 border-t border-border bg-card px-5 py-3">
              <button onClick={closeModal} className={`${btnSecondary} flex-1`}>Annuler</button>
              <button onClick={editingUser ? handleUpdateUser : handleCreateUser} disabled={isSubmitting}
                className={`${btnPrimary} flex-1`}>
                {isSubmitting
                  ? <><div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /><span>Enregistrement...</span></>
                  : <><Save className="h-4 w-4" /><span>{editingUser ? 'Modifier' : 'Créer'}</span></>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
