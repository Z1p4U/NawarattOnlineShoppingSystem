# Nawaratt System — Complete Source Export

Desktop source release supplied as `Nawaratt_v214_Source.zip`.

- Site version at export: **214**
- Framework: Vinext / React / TypeScript
- Runtime: Cloudflare Workers
- Database: Cloudflare D1 with Drizzle ORM
- File storage: Cloudflare R2

## Included

- Complete application interface and workflow source under `app/`
- All API routes under `app/api/`
- Database schema under `db/`
- Database migrations under `drizzle/`
- Shared UI components under `components/`
- Business data definitions under `data/`
- Runtime and build source under `build/` and `scripts/`
- Public application assets under `public/`
- Dependency lockfile and package configuration
- Sites deployment manifest under `.openai/`

## Intentionally excluded

- Production database records
- Uploaded photos, Excel files, and other live R2 objects
- Passwords, tokens, environment secrets, and temporary credentials
- `node_modules/` dependencies
- Generated `.vinext/`, `dist/`, `.next/`, and local runtime files
- Git history and repository credentials

## Local setup

Requirements:

- Node.js 22.13 or newer
- pnpm 11.25.0

On this Mac, the restored local database is under `.wrangler/state`. Start the built system from this project directory:

```bash
export PATH="/usr/local/bin:$PATH"
npm start -- --port 8787
```

Open http://127.0.0.1:8787. Press Ctrl+C to stop the server. The local database persists between runs.

For a fresh checkout, install the pinned dependencies and build:

```bash
corepack pnpm install --frozen-lockfile
npm run build
```

Rebuild after source changes. A fresh checkout also needs its own D1 database restore. The Desktop restoration used `Nawaratt_Full_DB_Backup_20261129_204518_UTC.json`; Git excludes the local database. The v214 source declares the D1 and R2 bindings in `.openai/hosting.json`.

## Important

This archive is the complete reproducible source code, not a production data
backup. Export the live D1 database and R2 files separately when a full
operational backup or migration is required.
