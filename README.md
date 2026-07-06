# Traffic Vision Hub

A real-time traffic monitoring control center dashboard. It simulates live CCTV camera feeds from multiple road sites, detects vehicles and speed violations, raises congestion alerts, and streams everything through an event-driven backend straight into a live dashboard UI.

## Features

- **Multi-camera control center** — three simulated camera feeds (highway, motorway, and city intersections) with vehicle detection overlays
- **Speed violation detection** — flags vehicles exceeding the configured speed limit, with license plate, lane, and speed details
- **Congestion alerts** — raises LOW/MEDIUM/HIGH/CRITICAL alerts based on vehicle density per intersection
- **Event-driven architecture (CEP)** — a lightweight Complex Event Processing core (event bus, event envelopes, idempotent receivers, bounded queues) feeds four downstream services: `AlertService`, `LoggingService`, `DashboardService`, and `ReportingService`
- **Live metrics** — per-service event counts, processing time, and duplicate-event tracking
- **Manual event injection** — trigger test vehicles, speeders, congestion, and event floods directly from the UI

## Tech Stack

- [React 18](https://react.dev/) + TypeScript
- [TanStack Start](https://tanstack.com/start) / [TanStack Router](https://tanstack.com/router) — file-based routing & SSR
- [Vite](https://vitejs.dev/) — dev server & build tool
- [Tailwind CSS v4](https://tailwindcss.com/) — styling
- [TanStack Query](https://tanstack.com/query) — data fetching

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) v18 or later
- npm (bundled with Node) — a `bun.lock` file is also present if you prefer [Bun](https://bun.sh/)

### Installation

```bash
# Clone the repository
git clone https://github.com/<your-username>/traffic-vision-hub.git
cd traffic-vision-hub

# Install dependencies
npm install
```

> **Note:** `npm install` may print some `npm warn ERESOLVE overriding peer dependency` warnings and a small number of audit vulnerabilities. These come from a Lovable.dev internal plugin expecting an older Vite version — they're harmless and don't affect the app. Run `npm audit fix` (without `--force`) if you want to clean up the audit warnings.

### Running the dev server

```bash
npm run dev
```

This starts Vite's dev server at **`http://localhost:8080`** (check your terminal output to confirm) with hot module reloading. The first run may take ~1 minute as Vite bundles dependencies for the first time — subsequent runs are much faster.

### Building for production

```bash
npm run build
npm run preview   # preview the production build locally
```

## Project Structure

```
traffic-vision-hub/
├── .gitignore                      # Files/folders Git should ignore (node_modules, build output, etc.)
├── .prettierignore                 # Files Prettier should skip when formatting
├── .prettierrc                     # Prettier formatting rules
├── README.md                       # This file
├── bun.lock                        # Bun lockfile (only used if you run the project with Bun)
├── bunfig.toml                     # Bun configuration
├── components.json                 # shadcn/ui config (paths, style, aliases for generating new UI components)
├── eslint.config.js                # ESLint rules
├── package-lock.json               # npm lockfile — pins exact dependency versions
├── package.json                    # Project metadata, scripts (dev/build/preview), dependencies
├── project.json                    # Project-level metadata
├── tsconfig.json                   # TypeScript compiler configuration
├── vite.config.ts                  # Vite build/dev server configuration
├── wrangler.jsonc                  # Cloudflare Workers/Pages deploy configuration
│
└── src/
    ├── styles.css                  # Global Tailwind/theme styles
    ├── router.tsx                  # TanStack Router instance setup
    ├── routeTree.gen.ts            # Auto-generated route tree (don't edit by hand)
    ├── server.ts                   # Server entry (TanStack Start SSR)
    ├── start.ts                    # App start/bootstrap entry
    │
    ├── assets/                     # Static media used by the app
    │   ├── 13636943-uhd_3840_2160_25fps.mp4   # CAM-01 demo footage (I-95 North)
    │   ├── 14612593_1080_1920_30fps.mp4       # CAM-02 demo footage (M25 Motorway)
    │   ├── 15303645_2160_3840_30fps.mp4       # CAM-03 demo footage (Route 66)
    │   ├── cam-01.mp4.asset.json               # Asset metadata for CAM-01 video
    │   ├── cam-02.mp4.asset.json               # Asset metadata for CAM-02 video
    │   └── cam-03.mp4.asset.json               # Asset metadata for CAM-03 video
    │
    ├── components/
    │   ├── CameraFeed.tsx           # Renders a camera video feed + simulated vehicle detection overlay
    │   └── ui/                      # shadcn/ui primitives (generated, reusable building blocks)
    │       ├── accordion.tsx
    │       ├── alert-dialog.tsx
    │       ├── alert.tsx
    │       ├── aspect-ratio.tsx
    │       ├── avatar.tsx
    │       ├── badge.tsx
    │       ├── breadcrumb.tsx
    │       ├── button.tsx
    │       ├── calendar.tsx
    │       ├── card.tsx
    │       ├── carousel.tsx
    │       ├── chart.tsx
    │       ├── checkbox.tsx
    │       ├── collapsible.tsx
    │       ├── command.tsx
    │       ├── context-menu.tsx
    │       ├── dialog.tsx
    │       ├── drawer.tsx
    │       ├── dropdown-menu.tsx
    │       ├── form.tsx
    │       ├── hover-card.tsx
    │       ├── input-otp.tsx
    │       ├── input.tsx
    │       ├── label.tsx
    │       ├── menubar.tsx
    │       ├── navigation-menu.tsx
    │       ├── pagination.tsx
    │       ├── popover.tsx
    │       ├── progress.tsx
    │       ├── radio-group.tsx
    │       ├── resizable.tsx
    │       ├── scroll-area.tsx
    │       ├── select.tsx
    │       ├── separator.tsx
    │       ├── sheet.tsx
    │       ├── sidebar.tsx
    │       ├── skeleton.tsx
    │       ├── slider.tsx
    │       ├── sonner.tsx
    │       ├── switch.tsx
    │       ├── table.tsx
    │       ├── tabs.tsx
    │       ├── textarea.tsx
    │       ├── toggle-group.tsx
    │       ├── toggle.tsx
    │       └── tooltip.tsx
    │
    ├── hooks/
    │   └── use-mobile.tsx           # Hook to detect mobile/responsive viewport
    │
    ├── lib/
    │   ├── utils.ts                 # Shared utility helpers (e.g. className merging)
    │   ├── error-capture.ts         # Global error capturing/handling
    │   ├── error-page.ts            # Fallback error page rendering
    │   └── cep/
    │       └── eventBus.ts          # Complex Event Processing core: event bus, event envelopes, idempotent receivers, bounded queue
    │
    └── routes/
        ├── __root.tsx               # Root layout route (wraps every page)
        └── index.tsx                # Home route — the main Control Center dashboard (cameras, alerts, metrics, event feed)
```

> **Not committed to Git** (excluded via `.gitignore`): `node_modules/` (installed dependencies — restore with `npm install`), `.tanstack/` (build cache).

## License

This project is provided as it is for educational/demo purposes.
