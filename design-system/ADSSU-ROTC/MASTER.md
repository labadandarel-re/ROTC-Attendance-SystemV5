# ADSSU ROTC Attendance System Design System

## Design direction

An institutional operations interface for cadet administration, training schedules, attendance scanning, and verified records. The interface should feel like a calm, dependable unit records desk: structured, direct, and operational. It should not resemble a generic SaaS marketing template.

Use the official ADSSU ROTC unit seal and existing Philippine Army seal as identity assets. Retain the approved Army olive, khaki, and brass palette. Do not add decorative gradients, glass panels, stock photos, invented dashboard metrics, or ornamental widgets.

## Color tokens

The source of truth is `source-react/src/index.css` followed by the product-wide responsive overrides in `source-react/src/ui-redesign.css`.

| Token | Light | Dark | Use |
|---|---|---|---|
| Page | `#E9E8DC` | `#11180F` | App canvas |
| Surface | `#FBFBF6` | `#1A2418` | Panels and cards |
| Raised | `#FFFFFF` | `#202D1D` | Inputs and dialogs |
| Soft | `#F1F1E8` | `#222F20` | Section headers and quiet controls |
| Ink | `#1E2717` | `#F0EDDF` | Primary text |
| Muted | `#59634B` | `#C3C9B8` | Secondary text |
| Border | `#D7DACB` | `#34432F` | Dividers and boundaries |
| Olive 950 | `#151B10` | `#0B1109` | Brand shell and navigation |
| Olive 700 | `#3D5733` | `#789365` | Primary action and active elements |
| Brass | `#D4AF37` | `#D4AF37` | Small markers and selected states |
| Success | `#176B3A` | `#9AD3A8` | Present and completed |
| Warning | `#805300` | `#E6C576` | Late and caution |
| Danger | `#A4161A` | `#EE9893` | Absent and errors |

Use semantic variables rather than component-level color literals. Physical ID card artwork has its own fixed print colors and is intentionally exempt.

## Typography

Use the bundled/system sans-serif stack for the application interface. Use the monospace stack only for IDs, codes, dates, times, and numeric records. Keep headings around 24–31px on desktop and 22–25px on mobile. Body text should remain at least 14px on desktop and 15–16px on mobile. Avoid decorative display fonts and ultra-bold text in admin screens.

## Layout and shape

- Desktop sidebar: approximately 260–272px; content max width 1440px.
- Main gutters: 20–48px depending on viewport.
- Use a 4px base rhythm, primarily 8, 12, 16, 24, and 32px.
- Panels use a clear border, 10–14px radius, and restrained separation.
- Interactive controls should be at least 42px on desktop and 44–48px on touch screens.
- Preserve dense records as real tables on desktop; use labeled record cards on narrow phones.
- Phone/tablet navigation uses no more than five visible bottom destinations, with additional pages in the More drawer.

## Component behavior

- Navigation marks the active view with color, shape, and accessible `aria-current`.
- Every button has hover, focus-visible, pressed, and disabled states.
- Forms use visible labels, persistent helper text where helpful, and clear validation feedback.
- Loading placeholders reserve space and match the eventual content.
- Attendance states retain textual labels; color is supplemental only.
- Icons use the project's single SVG icon component; no emoji as structural iconography.
- Dialogs and drawers support keyboard dismissal and visible focus.
- Respect reduced-motion settings.
- Connectivity status must reflect the actual health endpoint or the verified offline-local state. Never show a decorative live badge.

## Responsive rules

Check 390px, 640px, 768px, 1024px, and 1440px. Support landscape phones and safe areas. Avoid page-level horizontal overflow. Let wide desktop tables scroll in their own wrapper; switch dense tables to clearly labeled cards on phones. Fixed bottom navigation must reserve enough content padding so the final row and form actions remain reachable.

## Content rules

Use live system data only. Do not invent cadet names, schedules, counts, statuses, or operational claims. Label derived values with their session/roster context. Keep messages brief, specific, and recovery-oriented.
