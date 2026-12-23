import { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, CircleAlert, Download, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { useAppContext } from '../context/AppContext';
import {
  checkForPhotos, deleteOfflinePhotos, downloadPhotos, offlinePhotosSupported, onPhotoState, photoState, stopPhotoDownload,
} from '../utils/offlinePhotos';
import { accountCopyInfo } from '../utils/accountCopy';
import { onAccountSync } from '../utils/accountSync';
import { onPendingQuotesChange, pendingQuotes, sendPendingQuotes } from '../utils/offlineQuotes';
import { onPendingRequestsChange, pendingRequests, sendPendingRequests } from '../utils/offlineRequests';
import { isInstalledApp } from '../utils/kioskApp';
import { readSession } from '../utils/session';
import { offlineStore, type PendingQuote, type PendingRequest } from '../utils/offlineStore';

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: bytes < 10_000_000 ? 1 : 0 })} Mo`;
const count = (value: number) => value.toLocaleString('fr-FR');

/** True once this build is stored and opens without internet. */
async function appIsStored(): Promise<boolean> {
  if (typeof caches === 'undefined' || !navigator.serviceWorker?.controller) return false;
  const names = (await caches.keys()).filter(name => name.startsWith('stocky-app-'));
  for (const name of names) if (await (await caches.open(name)).match('/')) return true;
  return false;
}

const button = 'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50 touch:min-h-11';

/** What this device can do without internet: open Stocky, keep quotes, show photos. */
export function OfflineDialog({ onClose }: { onClose: () => void }) {
  const { state: { products }, syncInfo: { isOnline } } = useAppContext();
  const photos = useSyncExternalStore(onPhotoState, photoState);
  const { stored, missing } = photos;
  const [installed] = useState(isInstalledApp);
  const [appReady, setAppReady] = useState<boolean | null>(null);
  const [waiting, setWaiting] = useState<PendingQuote[]>([]);
  const [requests, setRequests] = useState<PendingRequest[]>([]);
  const [sending, setSending] = useState(false);
  const [account, setAccount] = useState<{ at: number; clients: number; quotes: number } | null>(null);
  useEffect(() => {
    const load = async () => {
      const info = await accountCopyInfo();
      setAccount(info ? { at: info.at, clients: await offlineStore.copyCount('clients', info.userId), quotes: await offlineStore.copyCount('copies', info.userId) } : null);
    };
    const refresh = () => { load().catch(() => undefined); };
    refresh();
    return onAccountSync(refresh);
  }, []);
  const remembered = readSession()?.remembered ?? false;

  useEffect(() => { checkForPhotos(products).catch(() => undefined); }, [products]);
  useEffect(() => {
    const check = () => { appIsStored().then(setAppReady).catch(() => setAppReady(false)); };
    check();
    const timer = setInterval(check, 3000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const load = () => { pendingQuotes().then(setWaiting).catch(() => undefined); };
    load();
    return onPendingQuotesChange(load);
  }, []);
  useEffect(() => {
    const load = () => { pendingRequests().then(setRequests).catch(() => undefined); };
    load();
    return onPendingRequestsChange(load);
  }, []);

  const send = async () => {
    setSending(true);
    try { await Promise.all([sendPendingQuotes(), sendPendingRequests()]); } finally { setSending(false); }
  };
  const percent = photos.total ? Math.round((photos.done / photos.total) * 100) : 0;

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Mode hors ligne</DialogTitle>
          <DialogDescription>Ce que cet appareil peut faire sans internet.</DialogDescription>
        </DialogHeader>

        <section className="space-y-1.5 text-sm">
          <h3 className="flex items-center gap-2 font-semibold text-foreground">
            {appReady ? <Check className="h-4 w-4 text-emerald-600" /> : appReady === null ? null : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            Application
          </h3>
          <p className="text-muted-foreground">
            {appReady ? 'Stocky s’ouvre sans internet sur cet appareil.' : 'Préparation en cours. Gardez Stocky ouvert avec internet quelques instants.'}
          </p>
          {!remembered && (
            <p className="flex gap-2 text-amber-700 dark:text-amber-400">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              Reconnectez-vous en cochant « Rester connecté » : sans cela, Stocky redemande le code à l’ouverture, ce qui est impossible hors ligne.
            </p>
          )}
        </section>

        <section className="space-y-1.5 border-t border-border pt-4 text-sm">
          <h3 className="flex items-center gap-2 font-semibold text-foreground">
            {account ? <Check className="h-4 w-4 text-emerald-600" /> : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            Données du compte
          </h3>
          <p className="text-muted-foreground">
            {account
              ? `${count(products.length)} produits, ${count(account.clients)} clients, ${count(account.quotes)} devis (12 derniers mois). Mis à jour le ${new Date(account.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`
              : 'Téléchargement automatique en cours…'}
          </p>
        </section>

        <section className="space-y-2 border-t border-border pt-4 text-sm">
          <h3 className="font-semibold text-foreground">Devis et demandes à envoyer : {waiting.length + requests.length}</h3>
          {waiting.length + requests.length === 0
            ? <p className="text-muted-foreground">Les devis et demandes kiosque enregistrés sans internet apparaissent ici, puis partent dès le retour de la connexion.</p>
            : (
              <>
                <ul className="space-y-1">
                  {waiting.map(entry => (
                    <li key={entry.id}>
                      <span className="font-medium text-foreground">{entry.quote.quoteNumber}</span>
                      <span className="text-muted-foreground"> · {entry.quote.customer.fullName || 'Sans nom'}</span>
                      {entry.error && <span className="block text-destructive">Refusé par le serveur : {entry.error}</span>}
                    </li>
                  ))}
                  {requests.map(entry => (
                    <li key={entry.id}>
                      <span className="font-medium text-foreground">Demande kiosque</span>
                      <span className="text-muted-foreground"> · {entry.customer.name || 'Coordonnées à compléter'}</span>
                      {entry.error && <span className="block text-destructive">Refusée par le serveur : {entry.error}</span>}
                    </li>
                  ))}
                </ul>
                <button onClick={send} disabled={!isOnline || sending} className={`${button} border border-border hover:bg-secondary`}>
                  <RefreshCw className={`h-4 w-4 ${sending ? 'animate-spin' : ''}`} />Envoyer maintenant
                </button>
              </>
            )}
        </section>

        <section className="space-y-2 border-t border-border pt-4 text-sm">
          <h3 className="font-semibold text-foreground">Photos des produits</h3>
          {!offlinePhotosSupported() ? <p className="text-muted-foreground">Ce navigateur ne permet pas de garder les photos.</p>
            : !installed && !stored && !photos.running ? <p className="text-muted-foreground">Installez Stocky sur l’écran d’accueil pour y garder les photos.</p> : (
            <>
              {photos.running ? (
                <>
                  <div role="progressbar" aria-label="Téléchargement des photos" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-secondary">
                    <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
                  </div>
                  <p className="tabular-nums text-muted-foreground">
                    {photos.total ? `${count(photos.done)} / ${count(photos.total)} fichiers · ${megabytes(photos.bytes)}` : 'Préparation…'}
                  </p>
                  <p className="text-muted-foreground">Gardez Stocky ouvert à l’écran. Vous pouvez fermer cette fenêtre et continuer à travailler.</p>
                </>
              ) : (
                <p className="text-muted-foreground">
                  {missing === null ? 'Vérification…'
                    : missing === 0 ? 'Toutes les photos sont sur cet appareil.'
                    : stored ? `${count(missing)} photo${missing > 1 ? 's' : ''} à télécharger.`
                    : `${count(missing)} photos, petites et grandes, environ 0,7 Go. À faire en Wi-Fi.`}
                </p>
              )}
              {photos.message && <p role="status" className="text-amber-700 dark:text-amber-400">{photos.message}</p>}
              <div className="flex flex-wrap gap-2">
                {photos.running
                  ? <button onClick={stopPhotoDownload} className={`${button} border border-border hover:bg-secondary`}>Arrêter</button>
                  : !!missing && (
                    <button onClick={() => { void downloadPhotos(products); }} disabled={!isOnline} className={`${button} bg-primary text-primary-foreground hover:bg-primary/90`}>
                      <Download className="h-4 w-4" />{stored ? 'Mettre à jour les photos' : 'Télécharger les photos'}
                    </button>
                  )}
                {!photos.running && !!stored && (
                  <button onClick={() => { if (window.confirm('Supprimer les photos gardées sur cet appareil ?')) void deleteOfflinePhotos().then(() => checkForPhotos(products, true)); }}
                    className={`${button} text-destructive hover:bg-destructive/10`}>
                    <Trash2 className="h-4 w-4" />Supprimer de l’appareil
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
