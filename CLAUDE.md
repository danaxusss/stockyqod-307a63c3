# Stocky QOD

Full project context (stack, layout, roles, rules) is in the handout below; read it before any task.

@AGENT_HANDOUT.md

## Quick reference
- Live: https://stocky.qodweb.com — Hostinger Node.js auto-deploys from `main`, so anything merged to `main` goes live.
- `npm run dev` (Vite), `npm run build`, `npm test` (Vitest), `npm run lint`
- Supabase edge functions deploy from `.github/workflows/deploy-supabase-functions.yml`.
- Plans for upcoming modules: `docs/` (comptabilité, inventaire, paie).
- UI is French, currency Dirhams (Dh), TVA 20% by default.
- Ask before bulk data changes (e.g. recategorising products): the owner approves them first.
