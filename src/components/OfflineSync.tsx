import { useCallback, useEffect, useRef } from 'react';
import { useAppContext } from '../context/AppContext';
import { useAccess } from '../hooks/useAccess';
import { useAuth } from '../hooks/useAuth';
import { syncAccount } from '../utils/accountSync';
import { onPendingQuotesChange } from '../utils/offlineQuotes';
import { quoteOwnerOf } from '../utils/quoteOwnership';

const EVERY_MS = 10 * 60 * 1000;
/** A quote was just sent or saved: wait for the changes that follow it. */
const AFTER_CHANGE_MS = 5000;

/**
 * Rendered for a signed-in user: downloads what the account needs to work
 * without internet right after the login, then keeps it up to date.
 */
export function OfflineSync() {
  const { currentUser, companyId, authReady } = useAuth();
  const { access } = useAccess();
  const { state: { products }, syncData } = useAppContext();
  const userId = currentUser?.id;

  const owner = quoteOwnerOf(currentUser);
  const quotes = !access.quotes || (access.ownQuotesOnly && !owner) ? 'none' : access.ownQuotesOnly && owner ? { ownedBy: owner } : 'all';
  const scope = JSON.stringify([companyId, currentUser?.new_role ?? null, currentUser?.cross_branch_read ?? false, currentUser?.is_superadmin ?? false, quotes]);
  const latest = useRef({ currentUser, quotes, scope, kiosk: access.kioskRequests, tasksOnly: access.tasksOnly });
  latest.current = { currentUser, quotes, scope, kiosk: access.kioskRequests, tasksOnly: access.tasksOnly } as typeof latest.current;

  const run = useCallback(() => {
    const now = latest.current;
    if (!now.currentUser?.id || now.tasksOnly || !navigator.onLine) return;
    syncAccount({ user: now.currentUser, quotes: now.quotes as never, scope: now.scope, kiosk: now.kiosk })
      .catch(error => console.warn('[offline] account copy not updated:', error));
  }, []);

  // The product list is first read before the login, when the server gives none.
  const productsAsked = useRef<string | null>(null);
  useEffect(() => {
    if (!userId || products.length || productsAsked.current === userId || !navigator.onLine) return;
    productsAsked.current = userId;
    syncData(true).catch(error => console.warn('[offline] products not loaded:', error));
  }, [userId, products.length, syncData]);

  useEffect(() => {
    if (!userId || !authReady) return;
    run();
    const timer = setInterval(run, EVERY_MS);
    let soon: ReturnType<typeof setTimeout> | undefined;
    const stop = onPendingQuotesChange(() => { clearTimeout(soon); soon = setTimeout(run, AFTER_CHANGE_MS); });
    window.addEventListener('online', run);
    return () => { clearInterval(timer); clearTimeout(soon); stop(); window.removeEventListener('online', run); };
  }, [userId, authReady, scope, run]);

  return null;
}
