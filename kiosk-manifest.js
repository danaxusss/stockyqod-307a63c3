// The kiosk app's web-app manifest for one kiosk, served at
// /kiosk/<token>/app.webmanifest by server.js (and by the Vite dev server).
//
// It is public/kiosk-manifest.webmanifest with a start address that carries
// the kiosk link: /kiosk/<token>/app. An iPad home-screen app has its own
// storage, separate from Safari's, so a start address without the link
// (the old /kiosk/app) could not know which kiosk to open there. Same id and
// scope for every kiosk: a device holds one kiosk app, next to the Stocky app
// (id "/", public/manifest.json).

export const KIOSK_MANIFEST_PATH = /^\/kiosk\/([0-9a-f-]{36})\/app\.webmanifest$/i;

/** The manifest JSON text for `token`, from the text of public/kiosk-manifest.webmanifest. */
export function kioskManifestFor(baseManifest, token) {
  const manifest = JSON.parse(baseManifest);
  manifest.start_url = `/kiosk/${token.toLowerCase()}/app`;
  return JSON.stringify(manifest, null, 2);
}

/**
 * Connect/Express middleware answering /kiosk/<token>/app.webmanifest.
 * `readBase` returns the text of the base manifest (read when asked, so the
 * dev server follows edits).
 */
export function kioskManifestMiddleware(readBase) {
  return (req, res, next) => {
    const path = (req.url || '').split('?')[0];
    const match = req.method === 'GET' || req.method === 'HEAD' ? KIOSK_MANIFEST_PATH.exec(path) : null;
    if (!match) return next();
    let body;
    try {
      body = kioskManifestFor(readBase(), match[1]);
    } catch (error) {
      return next(error);
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    // Browsers check the manifest of an installed app for updates; never a stale copy.
    res.setHeader('Cache-Control', 'no-cache');
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
