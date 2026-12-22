ADSSU ROTC V5.3.2 - UX/UI REDESIGN

This package contains the full source project with the V5.3.2 responsive React redesign.

IMPORTANT: Extract the ZIP first. Open PowerShell in the extracted project root, the folder containing package.json. If package.json is not visible, use:
  Get-ChildItem -Path . -Filter package.json -File -Recurse
Then change directory to the folder that contains the correct package.json.

REQUIRES
- Node.js 26.x (the package pins Node 26.x)
- XAMPP Apache and MySQL for the existing PHP/MariaDB API during integration testing

LOCAL TEST
  node -v
  npm ci
  npm test
  npm run test:php
  npm run build
  npm run dev

Open http://localhost:5173/ while Apache and MySQL are running.

SAFE UPDATE
- Extract into a new folder. Do not overwrite the current project or the live htdocs\rotc folder.
- Back up database adssu_rotc_v3, C:\xampp\htdocs\rotc, uploads, and C:\xampp\rotc-private\cadet-qr.key.
- Do not import fresh-install SQL into the existing database.
- Run the Windows installer only after the tests and production build pass.
- Keep the previous working site for rollback until live testing passes.

The redesign does not migrate Supabase/PostgreSQL, publish to GitHub/Vercel, or prove physical-device offline scanning. See README-UI-REDESIGN-V5.3.2.md and VERIFICATION-REPORT-V5.3.2-UX-UI.txt for scope and limitations.
