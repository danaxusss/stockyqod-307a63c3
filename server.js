import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { kioskManifestMiddleware } from './kiosk-manifest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

// The kiosk app's manifest for each kiosk (see kiosk-manifest.js).
const kioskManifest = fs.readFileSync(path.join(__dirname, 'dist', 'kiosk-manifest.webmanifest'), 'utf8');
app.use(kioskManifestMiddleware(() => kioskManifest));

// Serve static files from Vite build output
app.use(express.static(path.join(__dirname, 'dist')));

// SPA fallback — all routes serve index.html so React Router handles them
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Stocky running on port ${PORT}`);
});
