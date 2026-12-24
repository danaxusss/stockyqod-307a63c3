import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, MonitorSmartphone } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { KioskService, type KioskAdminProfile } from '../../utils/kioskService';
import { offlineKioskProfiles } from '../../utils/kioskOffline';
import { orDeviceCopy } from '../../utils/network';
import KioskPage from './KioskPage';

const PROFILE_KEY = 'stocky-kiosk-agent-profile';

/**
 * The kiosk in sales mode, for a signed-in staff member building a request or
 * a quote with a client on a tablet or phone. Opens the company's kiosk
 * directly (no trip through the kiosk settings); with several kiosks, the
 * last one chosen.
 */
export default function KioskAgentPage() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [profiles, setProfiles] = useState<KioskAdminProfile[] | null>(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<string | null>(() => {
    try { return localStorage.getItem(PROFILE_KEY); } catch { return null; }
  });

  useEffect(() => {
    let cancelled = false;
    orDeviceCopy(async () => (await KioskService.adminBootstrap()).profiles, offlineKioskProfiles)
      .then(found => { if (!cancelled) setProfiles(found.filter(profile => profile.enabled && profile.public_token && !profile.website)); })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'Kiosque indisponible.'); });
    return () => { cancelled = true; };
  }, []);

  const choose = (id: string | null) => {
    setChosen(id);
    try { if (id) localStorage.setItem(PROFILE_KEY, id); else localStorage.removeItem(PROFILE_KEY); } catch { /* not kept */ }
  };

  if (error) return <Centered><p className="font-semibold text-red-600">{error}</p><Link to="/" className="underline">Retour à l’accueil</Link></Centered>;
  if (!profiles) return <Centered><Loader2 className="h-8 w-8 animate-spin text-slate-400" /></Centered>;
  if (!profiles.length) {
    return (
      <Centered>
        <MonitorSmartphone className="h-10 w-10 text-slate-400" />
        <p className="text-lg font-bold">Aucun kiosque actif pour votre société.</p>
        <p className="text-sm text-slate-500">Un administrateur peut en créer un dans « Demandes kiosque ».</p>
        <Link to="/" className="underline">Retour à l’accueil</Link>
      </Centered>
    );
  }

  const profile = profiles.length === 1 ? profiles[0] : profiles.find(item => item.id === chosen);
  if (!profile) {
    return (
      <Centered>
        <MonitorSmartphone className="h-10 w-10 text-slate-400" />
        <p className="text-lg font-bold">Quel kiosque ouvrir ?</p>
        <div className="grid w-full max-w-sm gap-2">
          {profiles.map(item => (
            <button key={item.id} onClick={() => choose(item.id || null)} className="min-h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-start font-bold active:bg-slate-100">
              {item.name}{item.company?.name ? <span className="block text-sm font-normal text-slate-500">{item.company.name}</span> : null}
            </button>
          ))}
        </div>
        <Link to="/" className="underline">Retour à l’accueil</Link>
      </Centered>
    );
  }

  return (
    <KioskPage
      key={profile.public_token}
      agent={{
        token: profile.public_token as string,
        userName: currentUser?.custom_seller_name?.trim() || currentUser?.username || '',
        onExit: () => navigate('/'),
        onOpenQuote: quoteId => navigate(`/quote-cart/${quoteId}`),
        onOpenRequests: () => navigate('/kiosk-admin'),
      }}
    />
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center text-slate-700">{children}</main>;
}
