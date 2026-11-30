// A full page load, as opposed to a client-side route change. The kiosk needs
// it whenever the page must start over: the inline script in index.html picks
// the web-app manifest and icons at load time only, and signing out must not
// leave a half-torn-down app on screen. Kept in its own module so tests can
// replace it (jsdom cannot navigate).

let pending = false;

export function hardNavigate(url: string): void {
  pending = true;
  // replace(): the page left behind (a signed-out admin page, the staff app
  // on a kiosk tablet) must not come back with the Back button.
  window.location.replace(url);
}

/** True once this document has asked for a full page load that has not happened yet. */
export function hardNavigationPending(): boolean {
  return pending;
}
