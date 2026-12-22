# Vercel pre-deployment checklist

- [ ] GitHub repository is private and contains no secrets or live data.
- [ ] GitHub Actions V5.3.0 workflow passes.
- [ ] PHP application is hosted separately on an HTTPS origin and connects privately to MariaDB.
- [ ] Vercel project uses repository root, `npm run build`, and `dist` output.
- [ ] Production environment variables: `ROTC_PHP_APP_ORIGIN` (server-only) and `VITE_ROTC_MEDIA_PROXY=true` (build-time toggle only).
- [ ] After redeploy, `/api/auth.php?action=health` returns the PHP API health result.
- [ ] Login, CSRF refresh, session cookies, exports, and cadet photos work through the proxy.
- [ ] Camera access works over the deployed HTTPS domain.
- [ ] Offline preparation, scan queuing, online synchronization, same-user reauthentication, and conflict handling pass on at least one real phone/tablet.
- [ ] Backup/restore tested separately.

Vercel does not host the PHP application or MariaDB in this package. Supabase is not integrated; do not configure it as the database until a separate PostgreSQL backend migration has passed review.

- [ ] Confirm all upload requests fit the Vercel Functions request body limit (4.5 MB by default). If enabling the 20 MiB Public Beta, confirm Pro/Enterprise, Fluid compute, Performance 4 GB memory, Node.js runtime, and `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`; otherwise use a direct authenticated upload path to the PHP host.
