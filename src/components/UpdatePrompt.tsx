import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { Download } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { OfflineDialog } from './OfflineDialog';
import { useAppContext } from '../context/AppContext';
import { isInstalledApp } from '../utils/kioskApp';
import { acknowledgeProducts, checkForPhotos, downloadPhotos, newProductCount, onPhotoState, photoState } from '../utils/offlinePhotos';

const SNOOZE_KEY = 'stocky.updates.later';
const SNOOZE_MS = 24 * 60 * 60 * 1000;

/** "Plus tard" holds for a day, or until something else is new. */
function snoozed(what: string): boolean {
  try {
    const later = JSON.parse(localStorage.getItem(SNOOZE_KEY) || 'null');
    return later?.what === what && Date.now() - later.at < SNOOZE_MS;
  } catch { return false; }
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('fr-FR')} ${count > 1 ? many : one}`;

/**
 * In the installed app: one notice for new products and new photos, at the
 * first start and after each import. Photos are only downloaded from here or
 * from "Mode hors ligne", never by themselves.
 */
export function UpdatePrompt() {
  const { state: { products }, syncInfo: { isOnline }, syncData } = useAppContext();
  const photos = useSyncExternalStore(onPhotoState, photoState);
  const { pathname } = useLocation();
  const [installed] = useState(isInstalledApp);
  const [added, setAdded] = useState(0);
  const [hidden, setHidden] = useState('');
  const [progressOpen, setProgressOpen] = useState(false);

  useEffect(() => {
    if (!installed || !products.length || !isOnline) return;
    let live = true;
    // After the page itself has loaded.
    const timer = setTimeout(() => {
      checkForPhotos(products)
        .then(() => newProductCount(products))
        .then(count => { if (live) setAdded(count); })
        .catch(error => console.warn('[offline] updates not checked:', error));
    }, 1500);
    return () => { live = false; clearTimeout(timer); };
  }, [installed, products, isOnline]);

  if (progressOpen) return <OfflineDialog onClose={() => setProgressOpen(false)} />;

  const missing = photos.missing ?? 0;
  const first = photos.stored === 0;
  const what = `${missing}|${added}`;
  // Never over a quote being written.
  if (!installed || !isOnline || photos.running || (!missing && !added) || hidden === what || snoozed(what) || pathname.startsWith('/quote-cart')) return null;

  const later = () => {
    try { localStorage.setItem(SNOOZE_KEY, JSON.stringify({ what, at: Date.now() })); } catch { /* asked again next time */ }
    setHidden(what);
  };
  const updateNow = () => {
    setHidden(what);
    setAdded(0);
    void acknowledgeProducts(products);
    void syncData(true).catch(() => undefined);
    if (missing) { void downloadPhotos(products); setProgressOpen(true); }
  };
  const news = [added && !first ? plural(added, 'nouveau produit', 'nouveaux produits') : '', missing ? plural(missing, 'photo à télécharger', 'photos à télécharger') : ''].filter(Boolean).join(' et ');

  return (
    <Dialog open onOpenChange={open => { if (!open) later(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{first ? 'Préparer cet appareil' : 'Mise à jour disponible'}</DialogTitle>
          <DialogDescription>
            {first
              ? `Téléchargez les photos des produits pour les voir sans internet : ${news}, environ 0,7 Go. À faire en Wi-Fi.`
              : `${news}.${missing > 50 ? ' À faire de préférence en Wi-Fi.' : ''}`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap justify-end gap-2">
          <button onClick={later} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-secondary touch:min-h-11">Plus tard</button>
          <button onClick={updateNow} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 touch:min-h-11">
            <Download className="h-4 w-4" />{first ? 'Télécharger' : 'Mettre à jour'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
