import { useState, useEffect, useCallback } from 'react';
import { AppState, Product } from '../types';
import { StorageManager } from '../utils/storage';
import { getProducts, saveProducts, updateCachedProducts } from '../utils/database';
import { onPendingQuotesChange, pendingQuotes, sendPendingQuotes, startPendingQuotesSync } from '../utils/offlineQuotes';
import { updatePhotosQuietly } from '../utils/offlinePhotos';
import { keepLetterhead } from '../utils/companySettings';
import { readSession } from '../utils/session';
import { ProductUploadService } from '../utils/productUploadService';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';

export interface SyncInfo {
  state: SyncState;
  lastSync: Date | null;
  pendingChanges: number;
  isOnline: boolean;
}

let periodicSyncTimer: ReturnType<typeof setInterval> | null = null;

export function useApp() {
  const [state, setState] = useState<AppState>({
    role: StorageManager.getRole(),
    isOnline: navigator.onLine,
    hasNewData: false,
    products: [],
    meta: null
  });

  const [isLoading, setIsLoading] = useState(true);
  const [activeLoginModalRole, setActiveLoginModalRole] = useState<'user' | 'admin' | null>(null);
  const [syncInfo, setSyncInfo] = useState<SyncInfo>({
    state: 'idle',
    lastSync: null,
    pendingChanges: 0,
    isOnline: navigator.onLine,
  });

  const pullProducts = useCallback(async (): Promise<Product[]> => {
    setSyncInfo(prev => ({ ...prev, state: 'syncing' }));
    try {
      const products = await ProductUploadService.getAllProducts();
      await saveProducts(products);
      updatePhotosQuietly(products);
      keepLetterhead(readSession()?.user?.company_id).catch(error => console.warn('Letterhead not kept:', error));
      setSyncInfo(prev => ({ ...prev, state: 'idle', lastSync: new Date() }));
      return products;
    } catch (error) {
      setSyncInfo(prev => ({ ...prev, state: navigator.onLine ? 'error' : 'offline' }));
      throw error;
    }
  }, []);

  // Load products: local cache first, then cloud
  useEffect(() => {
    const loadProducts = async () => {
      try {
        setIsLoading(true);

        const cached = await getProducts();
        if (cached.length > 0) {
          setState(prev => ({ ...prev, products: cached }));
          setIsLoading(false);

          if (navigator.onLine) {
            pullProducts()
              .then(fresh => setState(prev => ({ ...prev, products: fresh })))
              .catch(err => console.warn('Background sync failed:', err));
          }
        } else {
          if (navigator.onLine) {
            const products = await pullProducts();
            setState(prev => ({ ...prev, products }));
          } else {
            setSyncInfo(prev => ({ ...prev, state: 'offline' }));
          }
          setIsLoading(false);
        }
      } catch (error) {
        console.error('Failed to load products:', error);
        setIsLoading(false);
      }
    };

    loadProducts();

    periodicSyncTimer = setInterval(() => {
      if (navigator.onLine) {
        pullProducts()
          .then(fresh => setState(prev => ({ ...prev, products: fresh })))
          .catch(err => console.warn('Periodic sync failed:', err));
      }
    }, 5 * 60 * 1000);

    return () => {
      if (periodicSyncTimer) {
        clearInterval(periodicSyncTimer);
        periodicSyncTimer = null;
      }
    };
  }, [pullProducts]);

  // Online/offline events
  useEffect(() => {
    const handleOnline = () => {
      setSyncInfo(prev => ({ ...prev, isOnline: true }));
      setState(prev => ({ ...prev, isOnline: true }));
      pullProducts()
        .then(fresh => setState(prev => ({ ...prev, products: fresh })))
        .catch(err => console.warn('Reconnect sync failed:', err));
    };
    const handleOffline = () => {
      setSyncInfo(prev => ({ ...prev, isOnline: false, state: 'offline' }));
      setState(prev => ({ ...prev, isOnline: false }));
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [pullProducts]);

  // Quotes saved without internet: count them for the menu and send them as
  // soon as possible.
  useEffect(() => {
    let live = true;
    const count = () => {
      pendingQuotes()
        .then(list => { if (live) setSyncInfo(prev => (prev.pendingChanges === list.length ? prev : { ...prev, pendingChanges: list.length })); })
        .catch(() => undefined);
    };
    const stopListening = onPendingQuotesChange(count);
    const stopSync = startPendingQuotesSync(count);
    count();
    return () => { live = false; stopListening(); stopSync(); };
  }, []);

  // Role changes from other tabs
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'inventory_role') {
        setState(prev => ({ ...prev, role: (e.newValue as AppState['role']) || 'sales' }));
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const syncData = useCallback(async (_forceSync = false): Promise<boolean> => {
    if (!state.isOnline) throw new Error('Sync requires internet connection');
    await sendPendingQuotes();
    const products = await pullProducts();
    setState(prev => ({ ...prev, products, hasNewData: false }));
    return products.length > 0;
  }, [state.isOnline, pullProducts]);

  // Apply edits saved to Supabase to the in-memory list and the offline
  // cache right away; otherwise pages keep showing the old values until the
  // next sync (up to 5 minutes).
  const applyProductChanges = useCallback((changes: Record<string, Partial<Product>>) => {
    if (!Object.keys(changes).length) return;
    setState(prev => ({
      ...prev,
      products: prev.products.map(product => changes[product.barcode] ? { ...product, ...changes[product.barcode] } : product),
    }));
    updateCachedProducts(changes).catch(error => console.warn('Product cache update failed:', error));
  }, []);

  const checkForUpdates = async (): Promise<boolean> => false;

  const getSyncStats = async () => ({
    productCount: state.products.length,
    pendingCount: syncInfo.pendingChanges,
  });

  const updateRole = (role: AppState['role']) => {
    setState(prev => ({ ...prev, role }));
    StorageManager.setRole(role);
  };

  const openLoginModal = (role: 'user' | 'admin' | null) => {
    setActiveLoginModalRole(role);
  };

  return {
    state,
    isLoading,
    syncStatus: null,
    syncInfo,
    syncData,
    applyProductChanges,
    checkForUpdates,
    getSyncStats,
    updateRole,
    activeLoginModalRole,
    openLoginModal
  };
}
