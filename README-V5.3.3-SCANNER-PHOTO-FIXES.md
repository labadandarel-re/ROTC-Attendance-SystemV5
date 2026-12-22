# ADSSU ROTC V5.3.3 - Scanner and Cadet Photo Fixes

## QR scanner verification display
- The last scan panel now appears above the scanning workspace, stays near the top while scrolling, and scrolls into view automatically when a scan result is generated.
- `QR VERIFIED` means the server (online) or the prepared local roster (offline) recognized the permanent cadet QR. It does not always mean attendance was recorded.
- `ATTENDANCE RECORDED` confirms that the server accepted the event. `PENDING SYNC` means an offline scan is only queued on the officer device. `ATTENDANCE NOT RECORDED` means the QR was recognized but the attendance request was rejected.
- The scan result preserves and displays the selected IN or OUT direction. It never switches direction automatically.

## Closed attendance window
The server remains authoritative and rejects attendance outside the configured window. The scanner now displays the session's configured opening/closing time in Philippine Time. If a QR is valid but the window is closed, the screen clearly identifies the cadet and says attendance was not recorded. Admin/S1 must select the correct session or create/configure the correct attendance window; the scanner does not bypass the time rule.

## Cadet photos
- The authenticated photo endpoint now supports both legacy `uploads/cadet-photos/cadet_<id>.jpg`-style names and current `cadet_<id>_<12-hex>.jpg` names, plus PNG/WEBP variants.
- Files must still resolve directly inside `uploads/cadet-photos`, be readable by Apache, and pass raster-image validation. Direct public folder access stays denied.
- ID card photo verification now shows the real HTTP/API error when the authenticated photo endpoint cannot return the saved file. If upload succeeded but browser display verification fails, the app preserves the server-returned cadet path and disables printing until the photo can be displayed.

## Validation performed in the editing environment
- `npm test`: 9 passed.
- `npm run test:php`: all included regression checks passed, including the new scanner/photo suite.
- PHP syntax: all API and test PHP files passed `php -l`.
- JavaScript/JSX/TypeScript source parse: 34 files parsed without syntax diagnostics using the system TypeScript transpiler.
- CSS parse: 0 errors in the redesigned stylesheet.
- A fresh Vite production build and live XAMPP/camera/photo tests were not run in this environment. Run `npm ci` and `npm run build` on the Windows PC with Node 26 before installation.
