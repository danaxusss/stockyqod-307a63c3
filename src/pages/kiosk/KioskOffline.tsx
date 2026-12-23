import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { kioskDeviceCopy, kioskPhotoSource, type KioskDeviceCopy } from '../../utils/kioskDeviceCopy';
import { checkForPhotos, downloadPhotos, onPhotoState, photoState } from '../../utils/offlinePhotos';
import { onPendingRequestsChange, pendingRequests } from '../../utils/offlineRequests';
import type { PendingRequest } from '../../utils/offlineStore';

// For the staff who look after the tablet: in French, like the sales mode.

const ASKED_KEY = 'stocky.kiosk.photos-asked';
const count = (value: number) => value.toLocaleString('fr-FR');

/** The tablet's copy and the photos it lacks. `ready` changes when the copy was refreshed. */
function useKioskCopy(token: string, ready: number) {
  const [copy, setCopy] = useState<KioskDeviceCopy | null>(null);
  const photos = useSyncExternalStore(onPhotoState, photoState);
  useEffect(() => {
    let live = true;
    kioskDeviceCopy(token).then(async kept => {
      if (!live || !kept) return;
      setCopy(kept);
      await checkForPhotos(kioskPhotoSource(kept));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [token, ready]);
  const download = useCallback(() => { if (copy) void downloadPhotos(kioskPhotoSource(copy)); }, [copy]);
  return { copy, photos, download };
}

function Progress({ photos }: { photos: ReturnType<typeof photoState> }) {
  const percent = photos.total ? Math.round((photos.done / photos.total) * 100) : 0;
  return (
    <>
      <div role="progressbar" aria-label="Téléchargement des photos" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full bg-slate-900 transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-2 text-sm text-slate-500">{photos.total ? `${count(photos.done)} / ${count(photos.total)} fichiers` : 'Préparation…'} · gardez le kiosque ouvert.</p>
    </>
  );
}

/** Once, when the kiosk app first opens: offers the photo download to whoever sets the tablet up. */
export function KioskPhotoPrompt({ token, ready }: { token: string; ready: number }) {
  const { copy, photos, download } = useKioskCopy(token, ready);
  const [asked, setAsked] = useState(() => { try { return !!localStorage.getItem(ASKED_KEY); } catch { return true; } });
  const [closed, setClosed] = useState(false);
  const [started, setStarted] = useState(false);
  if (closed || !copy || (asked && !started) || (!started && (photos.stored !== 0 || !photos.missing || !navigator.onLine))) return null;
  const remember = () => { try { localStorage.setItem(ASKED_KEY, '1'); } catch { /* asked again next time */ } setAsked(true); };
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 p-5 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby="kiosk-photos-title" className="w-full max-w-md rounded-3xl bg-white p-7 text-center text-slate-900 shadow-2xl">
        <h2 id="kiosk-photos-title" className="text-2xl font-black">Préparer cette tablette</h2>
        {!started ? (
          <>
            <p className="mt-3 text-lg text-slate-600">Téléchargez les photos pour que le kiosque les montre sans internet : {count(photos.missing || 0)} photos, environ 0,7 Go. À faire en Wi-Fi.</p>
            <div className="mt-7 grid grid-cols-2 gap-3">
              <button onClick={() => { remember(); setClosed(true); }} className="min-h-14 rounded-2xl border-2 border-slate-300 bg-white text-lg font-bold text-slate-700">Plus tard</button>
              <button onClick={() => { remember(); setStarted(true); download(); }} className="min-h-14 rounded-2xl bg-slate-900 text-lg font-bold text-white"><Download className="me-2 inline h-5 w-5" />Télécharger</button>
            </div>
            <p className="mt-4 text-sm text-slate-500">Plus tard : touchez 5 fois le logo de l’écran d’accueil.</p>
          </>
        ) : (
          <>
            {photos.running ? <Progress photos={photos} /> : <p role="status" className="mt-3 text-lg text-slate-600">{photos.message || 'Les photos sont sur cette tablette.'}</p>}
            <button onClick={() => setClosed(true)} className="mt-6 min-h-14 w-full rounded-2xl bg-slate-900 text-lg font-bold text-white">{photos.running ? 'Continuer pendant le téléchargement' : 'Fermer'}</button>
          </>
        )}
      </div>
    </div>
  );
}

/** In the staff window (5 taps on the logo): what the tablet can do without internet. */
export function KioskOfflineStatus({ token, ready }: { token: string; ready: number }) {
  const { copy, photos, download } = useKioskCopy(token, ready);
  const [waiting, setWaiting] = useState<PendingRequest[]>([]);
  useEffect(() => {
    const load = () => { pendingRequests().then(setWaiting).catch(() => undefined); };
    load();
    return onPendingRequestsChange(load);
  }, []);
  const refused = waiting.filter(entry => entry.error);
  return (
    <section className="mt-5 rounded-2xl bg-slate-100 p-4 text-start text-sm text-slate-700">
      <h3 className="font-bold text-slate-900">Sans internet</h3>
      <p className="mt-1">{copy
        ? `${count(copy.products.length)} produits sur cette tablette, mis à jour le ${new Date(copy.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`
        : 'Produits pas encore téléchargés : gardez le kiosque ouvert avec internet.'}</p>
      {waiting.length > 0 && <p className="mt-1 font-semibold">{count(waiting.length)} demande{waiting.length > 1 ? 's' : ''} à envoyer.</p>}
      {refused.map(entry => <p key={entry.id} className="mt-1 text-red-700">Refusée par le serveur : {entry.customer.name || 'sans nom'} {entry.customer.phone} ({entry.error})</p>)}
      {copy && (photos.running ? <Progress photos={photos} />
        : photos.missing === null ? <Loader2 className="mt-2 h-4 w-4 animate-spin" />
        : photos.missing === 0 ? <p className="mt-1">Toutes les photos sont sur cette tablette.</p>
        : (
          <>
            {photos.message && <p role="status" className="mt-1 text-amber-700">{photos.message}</p>}
            <button onClick={download} disabled={!navigator.onLine} className="mt-3 min-h-12 w-full rounded-xl bg-slate-900 px-3 font-bold text-white disabled:opacity-40">
              <Download className="me-2 inline h-4 w-4" />Télécharger {count(photos.missing)} photo{photos.missing > 1 ? 's' : ''}
            </button>
          </>
        ))}
    </section>
  );
}
