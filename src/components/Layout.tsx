import React, { ReactNode, Suspense, lazy, useState, useRef, useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { RefreshCw, Bot } from 'lucide-react';
import { useUserAuth } from '../hooks/useUserAuth';
import { useAppContext } from '../context/AppContext';
import { Sidebar } from './Sidebar';
import { CommandPalette } from './CommandPalette';
import { MobileHeader, MobileTabBar } from './MobileNav';
import { cartHiddenOn, documentTitle } from '../utils/pageTitles';
import { useIsTouch } from '../hooks/useMediaQuery';
import { onOpenAssistant, openAssistant } from '../utils/assistantEvents';

const AssistantPanel = lazy(() => import('./assistant/AssistantPanel'));

/** A pull starts on the page itself, at its top: not in a dialog or a bar over it, nor in a list that scrolls on its own. */
function canPullToRefresh(target: EventTarget, main: HTMLElement | null): boolean {
  if (!main || main.scrollTop > 0 || !(target instanceof Element)) return false;
  for (let el: Element | null = target; el && el !== main; el = el.parentElement) {
    if (el.scrollTop > 0 || el.getAttribute('role') === 'dialog' || getComputedStyle(el).position === 'fixed') return false;
  }
  return main.contains(target);
}

interface LayoutProps {
  children: ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const { isAuthenticated: isUserAuthenticated, authenticatedUser } = useUserAuth();
  const { syncData } = useAppContext();
  const { pathname } = useLocation();

  // Name the browser tab after the page, so tabs and history are readable.
  useEffect(() => { document.title = documentTitle(pathname); }, [pathname]);

  // Where the finger went down; null when this touch must not pull to refresh.
  const pullStart = useRef<{ x: number; y: number } | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const PULL_THRESHOLD = 80;
  const MAX_PULL_DISTANCE = 120;

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (!isUserAuthenticated) return;
    pullStart.current = e.touches.length === 1 && canPullToRefresh(e.target, mainRef.current)
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, [isUserAuthenticated]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (!isUserAuthenticated || !mainRef.current) return;
    const start = pullStart.current;
    if (!start) return;
    const deltaY = e.touches[0].clientY - start.y;
    // Scrolling the page or swiping sideways (tabs, photos) is not a pull.
    if (mainRef.current.scrollTop > 0 || Math.abs(e.touches[0].clientX - start.x) > Math.abs(deltaY)) {
      pullStart.current = null;
      setPullDistance(0);
      setIsPulling(false);
      return;
    }
    if (deltaY > 0) {
      const distance = Math.min(deltaY * 0.5, MAX_PULL_DISTANCE);
      setPullDistance(distance);
      setIsPulling(distance > 10);
    }
  }, [isUserAuthenticated]);

  const handleTouchEnd = useCallback(async () => {
    if (!isUserAuthenticated) return;
    if (isPulling && pullDistance >= PULL_THRESHOLD) {
      setIsSyncing(true);
      try { await syncData(true); } catch (e) { console.error(e); } finally { setIsSyncing(false); }
    }
    setPullDistance(0);
    setIsPulling(false);
    pullStart.current = null;
  }, [isUserAuthenticated, isPulling, pullDistance, syncData]);

  const [chatOpen, setChatOpen] = useState(false);
  // Once opened it stays loaded, so closing it (to look at a product, say)
  // keeps the conversation and an answer still being written.
  const [chatUsed, setChatUsed] = useState(false);
  useEffect(() => onOpenAssistant(() => { setChatUsed(true); setChatOpen(true); }), []);
  const closeChat = useCallback(() => setChatOpen(false), []);
  // The floating quote cart (outside this layout) shifts left by this width.
  useEffect(() => {
    const root = document.documentElement;
    if (chatOpen) root.style.setProperty('--assistant-width', window.matchMedia?.('(min-width: 1280px)').matches ? '24rem' : '20rem');
    return () => { root.style.removeProperty('--assistant-width'); };
  }, [chatOpen]);
  const isTouch = useIsTouch();

  return (
    // h-dvh, not h-screen: in iPad and iPhone Safari 100vh is taller than
    // the visible area, which hid the bottom of the menu and of every page.
    // Installed on the home screen, the status bar sits over the page: the
    // top inset keeps the menu and titles below it.
    <div className="h-dvh bg-background flex overflow-hidden pt-[env(safe-area-inset-top)]">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[300] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg">
        Aller au contenu
      </a>
      {/* Menu opened over the page (phones, and tablets below 1024 px) */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      <Sidebar
        mobileOpen={mobileSidebarOpen}
        onMobileClose={() => setMobileSidebarOpen(false)}
        onRequestOpen={() => setMobileSidebarOpen(true)}
        onOpenAssistant={openAssistant}
      />
      {/* Tablets (iPad portrait): the menu is a slim icon rail that opens over
          the page, so pages get the width. The rail floats; this keeps its place. */}
      <div className="hidden w-20 shrink-0 md:block lg:hidden" aria-hidden="true" />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Phone: page name and back arrow (the menu is in the bottom bar) */}
        <MobileHeader />

        {/* Pull-to-refresh indicator */}
        {isUserAuthenticated && (isPulling || isSyncing) && (
          <div
            className="absolute top-4 left-1/2 z-40 -translate-x-1/2 transition-all duration-300"
            style={{ transform: `translateX(-50%) translateY(${Math.max(0, pullDistance - 40)}px)` }}
          >
            <div className="bg-card rounded-full p-2.5 shadow-[0_4px_16px_rgba(0,0,0,0.12)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.5)] border border-border/60">
              <RefreshCw className={`h-4 w-4 text-primary ${isSyncing ? 'animate-spin' : ''}`} />
            </div>
          </div>
        )}

        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          // Room under the content for the floating quote cart (and, on
          // phones, the bottom bar), so they never cover the last row.
          className={`flex-1 overflow-y-auto overscroll-y-contain px-4 pt-4 focus:outline-none pb-28 ${cartHiddenOn(pathname) ? 'md:pb-6' : 'md:pb-20'}`}
          onTouchStart={isUserAuthenticated ? handleTouchStart : undefined}
          onTouchMove={isUserAuthenticated ? handleTouchMove : undefined}
          onTouchEnd={isUserAuthenticated ? handleTouchEnd : undefined}
          // Never transform <main> while pulling: a transform makes every
          // position:fixed element of the page (dialogs, bottom action bars)
          // position against <main> instead of the screen.
        >
          {children}
        </main>

        <footer className="hidden py-2 border-t border-border/30 shrink-0 md:block">
          <div className="px-4 text-center">
            <p className="text-[11px] text-muted-foreground font-medium tracking-wide">
              Stocky V2.2 · Cuisimat Gr ·{' '}
              <a href="https://www.qodweb.com" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center text-primary underline underline-offset-2 hover:no-underline">
                QodWeb
              </a>
              {' '}2026
            </p>
          </div>
        </footer>
      </div>

      <MobileTabBar onMenu={() => setMobileSidebarOpen(true)} />
      <CommandPalette />

      {/* Assistant: the whole screen on a phone, a side panel from 768 px
          (over the page below 1024 px). */}
      {chatOpen && <div className="fixed inset-0 z-40 hidden bg-black/40 md:block lg:hidden" onClick={() => setChatOpen(false)} aria-hidden="true" />}
      {chatUsed && (
        <div className={`${chatOpen ? 'flex' : 'hidden'} fixed inset-0 z-50 flex-col bg-card md:left-auto md:w-96 md:border-l md:border-border/40 md:shadow-2xl lg:static lg:z-auto lg:w-80 lg:shrink-0 lg:shadow-none xl:w-96`}>
          <Suspense fallback={<div className="flex flex-1 items-center justify-center"><RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Chargement" /></div>}>
            <AssistantPanel key={authenticatedUser?.id} open={chatOpen} onClose={closeChat} />
          </Suspense>
        </div>
      )}

      {/* AI Chat tab button — wide mouse-driven screens only: on a tablet it
          covered the page's right edge (the assistant is in the account menu there). */}
      {!chatOpen && !isTouch && (
        <button
          onClick={openAssistant}
          title="Assistant IA"
          aria-label="Assistant IA"
          className="hidden lg:flex fixed right-0 top-1/2 -translate-y-1/2 z-30 flex-col items-center gap-1 py-3 px-1.5 bg-primary text-primary-foreground rounded-l-lg shadow-lg hover:bg-primary/90 transition-colors"
        >
          <Bot className="h-4 w-4" />
          <span className="text-[10px] font-semibold tracking-wide [writing-mode:vertical-lr] rotate-180">IA</span>
        </button>
      )}
    </div>
  );
}
