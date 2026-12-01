// Types for kiosk-manifest.js (plain JavaScript so that server.js can run it as is).
import type { IncomingMessage, ServerResponse } from 'http';

export const KIOSK_MANIFEST_PATH: RegExp;
export function kioskManifestFor(baseManifest: string, token: string): string;
export function kioskManifestMiddleware(
  readBase: () => string,
): (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void;
