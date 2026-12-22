# Offline attendance operations

## Before training

- Check the offline-ready count. Historical QR values that are still accepted by the online legacy-compatibility check may not be verifiable offline unless their current SHA-256 token hash is present in the prepared roster. Resolve missing entries while connected; do not rotate permanent QR codes just to clear the warning.

- Use an HTTPS URL or `localhost`; camera and Web Crypto are unavailable on ordinary insecure LAN HTTP pages.
- Sign in as the Attendance Officer who will perform the scan duty.
- Keep the device date/time on automatic network time.
- Select the correct open session and choose the attendance direction explicitly.
- Press **Prepare this session for offline scanning** while online. Confirm the visible ready count.
- Keep the device screen locked when unattended. Do not clear browser storage while attendance is pending.

## During connectivity loss

- Continue to scan the permanent QR code in the selected IN or OUT mode.
- A local success message means only that the scan was saved on the device. It is not yet in the central attendance register.
- Do not switch accounts or clear site data. The queue is designed to contain IDs, direction, time, UUID, and QR hash only.
- The same-direction 120-second duplicate guard runs locally and is enforced again by the server.

## After connectivity returns

- Keep the app open or reopen it online using the same Attendance Officer account. Sync also starts when the scanner opens and when the app returns to the foreground.
- The app retries pending queue entries and shows pending / failed counts.
- A scan is marked synced only after the PHP API returns success (including a recognized duplicate UUID response).
- Failed items remain stored with their server error. Do not delete them to make the counter look clear. Ask Admin/S1 to review rejected session, roster, time, or QR conflicts.

## Limitations

Background Sync support varies by browser. The app also synchronizes on the browser `online` and `focus` events and when it is reopened online. If the browser has closed the page or has no live client, it may defer synchronization until the next app launch.

Logging out clears cached roster/profile details and the private photo cache, but deliberately preserves pending/failed attendance queue items. Sign back in with the original Attendance Officer account to synchronize those records.

The offline roster is a snapshot. Revocations, cadet deactivation, roster edits, or session changes made after the last preparation are rechecked by the server when queued records arrive. A device clock can be changed by its owner; timestamp validation is a sanity check, not a trusted hardware timestamp. Use trusted officer devices and retain administrative review of failed records.

**Pending-queue data-loss warning:** The unsynchronized queue is stored in that browser profile's IndexedDB. Clearing browser/site data, uninstalling/resetting the browser or PWA, changing to another browser profile, or losing/damaging the device before synchronization can permanently remove pending scans. Do not clear storage, reinstall the app, or reset the device while pending or failed attendance exists. Keep the device charged, screen-locked when unattended, and synchronize as soon as service returns. Where feasible, keep a controlled secondary attendance record until the server confirms sync.
