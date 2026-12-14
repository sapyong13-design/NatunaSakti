# NatunaSakti Design System (`DESIGN.md`)

**Aesthetic Direction:** Persona 3 Reload (`SEES Daylight Split-Chrome` in Light Mode · `Dark Hour Midnight` in Dark Mode) tailored for an **Operate** judicial monitoring application at Pengadilan Negeri Natuna Kelas II. *(Internal design reference only — never expose `Persona 3 Reload`, `P3R`, `SEES`, or `Dark Hour` wording in UI copy, `releaseNotes.js`, `CHANGELOG.md`, `README.md`, or `HANDOFF.md`.)*

## 1. Typography & Brand Assets
Self-hosted variable WOFF2 fonts imported from `frontend/src/assets/fonts/` and declared in `frontend/src/assets/styles/fonts.css` (Vite-bundled for `--base=/natunasakti/` compatibility):
- **Display & UI Body (`--font-display`, `--font-sans`):** `Geist` (`100`–`900` variable).
- **Case IDs, Timestamps & Numerals (`--font-mono`):** `Geist Mono` (`100`–`900` variable) with `font-variant-numeric: tabular-nums`.
- **User Accessibility Scale:** Controlled via TopBar `Aa` popover (`Normal 100%` / `Besar 106%` via `--ns-font-scale`) alongside **`Animasi Antarmuka`** (`ns-reduced-motion`).
- **Rebranded Logo Assets (`frontend/public/`):** High-DPI transparent PNGs `brand-logo-horizontal-dark.png` (900×372, white `Natuna` on dark navy sidebar), `brand-logo-horizontal-light.png` (900×372, dark-navy `Natuna` for light surfaces), and `brand-logo-icon.png` (256×256, collapsed sidebar emblem & browser favicon).

## 2. Color & Surface Elevation
Source of truth: `frontend/src/composables/useTheme.js` (`applyTheme`, kebab-cased `[a-z0-9][A-Z]` CSS custom properties on `document.documentElement`).

### Light Mode — SEES Daylight Split-Chrome
Anti-glare slate-mist canvas paired with a permanent Deep SEES Navy sidebar anchor (`#0C1B33`) and crisp porcelain surfaces:
- **Canvas (`--bg`, `--gradient-bg`):** `#D5DFED` (`#DBE4F1 -> #CFDCEB`)
- **Sidebar Anchor (`--bg-sidebar`):** `#0C1B33` (`#0D1E38 -> #091529`) with light cool-steel ink (`#CBD8EB`)
- **Elevated Cards / TopBar (`--bg-2`, `--surface`):** `#FAFCFF` (frosted porcelain TopBar `rgba(242, 246, 252, 0.96)`)
- **Recessed Headers / Wells (`--surface-2`):** `#E6EEF8`
- **Interactive Controls (`--control-bg`, `--control-border`):** `#FFFFFF` / `#B3C3D8`
- **Primary Text (`--text`, `--text-2`, `--text-3`):** `#0C1B33` / `#2C3F5E` / `#506584`
- **P3R Accents:** Cobalt `#1D4ED8` (`--accent`, `--p3-cobalt`), Sky `#0284C7` (`--p3-cyan`), Gradient `linear-gradient(125deg, #0284c7 0%, #1d4ed8 100%)` (`--p3-slash-grad`).

### Dark Mode — Dark Hour Midnight
- **Canvas (`--bg`):** `#070E1A`
- **Sidebar (`--bg-sidebar`):** `#0A1324`
- **Cards (`--bg-2`, `--surface`):** `#0E192D` / `rgba(14, 25, 45, 0.92)`
- **Interactive Controls (`--control-bg`, `--control-border`):** `rgba(56, 189, 248, 0.08)` / `rgba(148, 197, 255, 0.18)`
- **P3R Accents:** Sky `#38BDF8` (`--accent`, `--p3-cyan`), Cobalt `#3B82F6` (`--p3-cobalt`), Gradient `linear-gradient(125deg, #0ea5e9 0%, #2563eb 100%)` (`--p3-slash-grad`).

## 3. Component & Layout Contracts
- **Shared Container Width:** All main operational views (`Dashboard`, `Si Cepu`, `Monitoring EIS`, `Monitoring Sinkron`) cap at `max-width: 1480px; margin-inline: auto`.
- **Unclipped Borders Rule:** Never apply diagonal `clip-path` polygons to bordered cards, inputs, or outlined pills; reserve P3R diagonal slashes strictly for filled primary tabs (`.sc-tab.is-active`, `.dashboard-tab-list button[aria-selected="true"]`, `.eis-tabs button[aria-selected="true"]`), ambient hero/sidebar accents (`::after`), and solid status stamps (`.sc-p3-stamp`).
- **Modern Table & Hairline Rhythm:** Operational tables (`PerkaraTable`, `SiCepuDailyTab`, `SiCepuAuditTab`, `MonitoringEisView`) use `12px` outer radius, `2px` cyan top accent edge, sticky uppercase micro-headers, `var(--border-soft)` horizontal row hairlines without vertical box clutter, left `3px` status rails (danger/warn/success), and unified metric strips instead of nested boxes-in-boxes.
- **P3R Kinetic Motion & Reduced-Motion Guard:** Page transitions (`.ns-p3-page-*`), tab wipes, row stagger (`<= 140ms` cap via `--row-idx`), kinetic row beam hover (`4px` cyan bar + `2px` micro-shift), primary button diagonal sheen, and numeric KPI count-ups (`AnimatedNumber`) all honor `html.ns-reduced-motion` (TopBar `Aa -> Animasi Antarmuka`) and OS `prefers-reduced-motion`.
- **Sidebar Hierarchy:** Always highlight only the active leaf route with the P3R gradient; keep expanded parent groups clean without competing borders or backgrounds. Group disabled placeholder modules under `SEGERA HADIR`.
- **Vue Scoped CSS Rule:** Never use `:global([data-mode="light"]) .child` inside Vue `<style scoped>`; write `[data-mode="light"] .child` directly.
