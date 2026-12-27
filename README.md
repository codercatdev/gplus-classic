<div align="center">

<img src="public/og-image.jpg" alt="Google+ Classic — Circles, Streams, Communities & Hangouts" width="100%" />

# Google+ Classic

**A full-featured, dual-era rebuild of classic Google+ — built, audited, browser-tested, and deployed on [Google Antigravity Apps](https://antigravity.google/docs/apps/).**

[![Live App](https://img.shields.io/badge/Live_Demo-Cloud_Run-dd4b39?style=for-the-badge&logo=googlecloud&logoColor=white)](https://gplus-classic-qs5gg256ta-ue.a.run.app)
[![Built with Antigravity](https://img.shields.io/badge/Built_with-Google_Antigravity_Apps-4285f4?style=for-the-badge&logo=google&logoColor=white)](https://antigravity.google/docs/apps/)
[![React 19](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Firestore](https://img.shields.io/badge/Database-Cloud_Firestore-ffca28?style=for-the-badge&logo=firebase&logoColor=black)](https://firebase.google.com/docs/firestore)
[![Repository](https://img.shields.io/badge/GitHub-codercatdev%2Fgplus--classic-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/codercatdev/gplus-classic)

[Live Demo](https://gplus-classic-qs5gg256ta-ue.a.run.app) · [Visual Tour](#-visual-tour) · [Feature Breakdown](#-what-this-is--complete-feature-breakdown) · [Architecture](#%EF%B8%8F-architecture--technical-highlights) · [Build with Antigravity Apps](#-how-to-build--deploy-this-with-google-antigravity-apps) · [Local Dev](#-local-development)

</div>

---

## ✨ What Is This?

**Google+ Classic** is a nostalgic yet modern, responsive full-stack web application that brings back the defining features of Google+ (2011–2015) — **Circles**, **Home Stream**, **Dual-Era Shell (`2012 Classic` ↔ `2015 Material Redesign`)**, **Google+ Ripples**, **Communities**, **Collections**, **Events with Party Mode**, **Photos & Auto Awesome**, **Hangouts On Air**, **Huddle Messenger**, **Mr. Jingles Notifications**, **Games Arcade**, **Local + Zagat Reviews**, **Brand Pages + Embeddable Badges**, **Profiles + Vanity URLs**, and **Google Takeout** — backed by **Cloud Run**, **Cloud Firestore**, and **Firebase Authentication (Google Sign-In)**.

Every desktop and mobile screenshot below was captured live against production via **Playwright**.

---

## 📸 Visual Tour

### Dual-Era Stream (`2012 Classic` ↔ `2015 Material Redesign`)

Switch instantly between the 2012 dark-ribbon & sandbar layout and the bold-red 2015 multi-column card shell with a floating compose button.

| 2012 Classic Shell | 2015 Material Redesign Shell |
| :---: | :---: |
| ![Home Stream 2012 Classic](docs/screenshots/01-home-stream-2012.png) | ![Home Stream 2015 Redesign](docs/screenshots/02-home-stream-2015.png) |

### Social Graph (`People & Circles` & `Google+ Ripples`)

Organize contacts into intentional Circle orbit rings (or toggle 2015 checkbox matrix mode) and visualize how public posts propagate across generations and languages.

| People & Circles Orbit Rings | Google+ Ripples Propagation Graph |
| :---: | :---: |
| ![People and Circles Orbit Rings](docs/screenshots/03-circles-rings.png) | ![Google+ Ripples Graph](docs/screenshots/04-ripples-graph.png) |

### Groups & Live Events (`Communities` & `Events Party Mode`)

Topic-based Communities with category filters alongside Events featuring RSVP counts, `.ics` calendar downloads, and live Party Mode photo rolls.

| Communities Directory | Event Detail & Party Mode |
| :---: | :---: |
| ![Communities Directory](docs/screenshots/06-communities.png) | ![Event Detail with Party Mode](docs/screenshots/07-events-party-mode.png) |

### Media, Live Video & Arcade (`Photos`, `Hangouts On Air`, `Games`)

Cloud albums with Auto-Backup & Creative Kit, live Hangouts On Air studio rooms with virtual props and Q&A, and three playable HTML5 Canvas arcade games with Circle leaderboards.

| Photos & Auto Awesome Studio | Hangouts On Air Studio |
| :---: | :---: |
| ![Photos Cloud Albums](docs/screenshots/05-photos-studio.png) | ![Hangouts On Air Studio](docs/screenshots/08-hangouts-studio.png) |

<p align="center">
  <img src="docs/screenshots/09-games-arcade.png" alt="Google+ Games Arcade — Plus-Birds Slingshot" width="88%" />
  <br />
  <em>Google+ Games Arcade — Plus-Birds Slingshot running live with Circle &amp; global leaderboards</em>
</p>

### Responsive Mobile Experience (`390×844` Retina)

Optimized for `360px–430px` screens with a compact mobile header, slide-out navigation drawer (including mobile Era switcher), independently scrollable `<dialog>` modals with pinned footers, and HD multi-photo upload previews.

| Mobile Home Stream | Mobile Multi-Photo HD Composer |
| :---: | :---: |
| <img src="docs/screenshots/10-mobile-stream.png" alt="Mobile Home Stream" width="320" /> | <img src="docs/screenshots/11-mobile-composer-hd.png" alt="Mobile Post Composer with Two HD Photos" width="320" /> |

---

## 🧩 What This Is — Complete Feature Breakdown

| Area | Implemented Features |
| :--- | :--- |
| **Dual-Era Shell & Navigation** | Instant `2012 Classic` (sandbar + dark ribbon) ↔ `2015 Redesign` (bold red header + multi-column cards + FAB) switcher on desktop & mobile drawer, left nav, global Search Plus Your World bar, Mr. Jingles bell popover, and Huddle chat dock. |
| **Home Stream & Post Composer** | Circle-scoped feed filters (`All`, `Public`, custom Circles), single/two-column toggle, rich formatting (`*bold*`, `_italic_`, `-strikethrough-`), `#hashtag` & `+mention` autocomplete, **up to 4 HD photos per post** (multi-select + clipboard paste, **25 MB raw source limit**, animated GIFs preserved up to 3.8 MB, external URLs up to 4,096 chars), Link previews, Polls (2–5 options, single/multi-vote), Locations, Audience picker (`Public`, `Circles`, `Community`, `Collection`), dirty-close Discard guard, inline `role="alert"` validation, `+1` reactions, nested comments, reshares, pin/lock/mute/delete, and external `+1` web URL bookmarking. |
| **Google+ Ripples** | Interactive pan/zoom SVG visualization tracing public reshare trees by generation and language, with wave playback, influencer leaderboard, and cycle-safe radial layout. |
| **People & Circles** | Classic **2011 Orbit Rings** drag-and-drop deck plus **2015 Checkboxes** matrix mode, Find People directory, Create/Edit Circle modals, custom Circle colors, and owner-scoped `users_private` storage. |
| **Profiles, Pages, Badges & Takeout** | Full user profiles (`/u/:uid` and `/+:vanity`) with 6 public tabs (`Posts`, `About & Authorship`, `Collections`, `Photos`, `+1's`, `Events`), owner-only `Visitors` log, **Views Insights** chart modal, Edit Profile & Vanity URL editor, **Brand Pages** directory + creation + Identity switching (`Post as Page`), interactive **Badge Builder** & standalone `/badge/:pageId` embed route, and **Google Takeout** JSON/HTML archive preview & export across 9 categories. |
| **Communities, Collections & Events** | Public/private Communities with categories, membership/mod roles & quick-post; curated Collections with custom accents & follow toggles; Events with Going/Maybe/No RSVPs, `.ics` calendar invite export, **Party Mode** photo roll, and fullscreen slideshow `<dialog>`. |
| **Discovery & Search** | **Sparks** interest feeds (pin up to 20 topics), **What's Hot** ranked trend stream, **Discover** hub, **Search Plus Your World** across posts/people/communities/collections/pages/hashtags, and **+Mentions** inbox. |
| **Photos & Creative Suite** | **Cloud Albums** & Lightbox viewer (keyboard nav, `+1`, format export, share-to-stream), **Auto-Backup Batch Importer** (up to 25 MB/file, bounded decode, HD compression stats), **Creative Kit** darkroom (exposure/filters/frames/rotate/crop), **Auto Enhance** before/after scrubber, and **Auto Awesome** (`Motion`, `Photo Booth`, `HDR`, `Twinkle & Snow`). |
| **Hangouts On Air & Huddle** | Lobby + Create Hangout modal, Studio rooms with Avatar Studio mode, WebRTC signaling hooks, live **Virtual Props** (`Top Hat`, `Mustache`, `Pixel Glasses`, `Santa Hat`), editable **Lower-Third Banners**, **Applause** bursts, **On Air Q&A** queue (up to 10 questions + upvotes), room chat with photo sharing, and collapsible **Huddle Messenger** dock. |
| **Mr. Jingles & Games Arcade** | **Mr. Jingles** notification bell popover (Social & Games tabs, unread badges, mark read) plus **3 playable HTML5 Canvas arcade games** with synthesized Web Audio SFX, touch controls, server-verified leaderboards (`Everyone` / `My Circles`), and friend challenges: **Plus-Birds Slingshot**, **Circle Gems Match-3**, and **Plus Invaders**. |
| **Local & Zagat Reviews** | Google Maps + Zagat 0–30 (`Food`, `Decor`, `Service`) review modal with cost tiers, device photo upload, search chips, and graceful `role="alert"` fallback banner when Places/Maps backend APIs are restricted on Starter Tier. |
| **SEO, Social Cards & Resilience** | OpenGraph (`public/og-image.jpg`, 1200×630), Twitter Card (`public/twitter-image.jpg`, 1200×675), JSON-LD `@graph` (`WebSite`), `robots.txt`, `sitemap.xml`, `manifest.webmanifest`, `apple-touch-icon.png`, React `ErrorBoundary`, global security headers, and strict `firestore.rules`. |

---

## 🏗️ Architecture & Technical Highlights

```mermaid
flowchart LR
  Browser["React 19 + Vite SPA\n(src/)"] -->|"HTTPS / JSON (gzip)\nRaw Binary Media"| Server["Express 5 Server\nCloud Run (server.js)"]
  Browser <-->|"Google Sign-In\nFirebase Auth SDK"| Auth["Firebase Authentication"]
  Browser <-->|"Realtime Queries\n(Scoped Rules)"| Firestore["Cloud Firestore\ngoogle-plus-db"]
  Server -->|"Admin SDK\nSeed, Counters, Media Chunks"| Firestore
  Server -->|"Verify ID Tokens"| Auth
  Server -.->|"Server-Side Proxy\n(when billing/API enabled)"| Maps["Google Maps Platform\nPlaces / Routes / Geocode"]
```

### Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.8, Vite 7, Lucide Icons, native HTML `<dialog>` & Popover API, CSS custom properties (`2012` / `2015` themes) |
| **Backend** | Node.js 22, Express 5 (`server.js`), Firebase Admin SDK, `node:zlib` gzip compression, `node:crypto` ID generation |
| **Data & Auth** | Cloud Firestore Enterprise named database (`google-plus-db`), Firebase Auth (Google Sign-In), declarative `firestore.rules` |
| **Maps** | `@vis.gl/react-google-maps` + server-side `/api/places/*`, `/api/geocode`, and `/api/routes` proxies |
| **Hosting** | Google Cloud Run (`us-east1`, direct `--no-build` source deployment via Antigravity Apps) |

### Key Engineering Decisions

- **Crash-Safe HD Image Pipeline (`src/lib/mediaUpload.ts` + `server.js`):**
  - Accepts raw uploads up to **25 MB** and decodes via `createImageBitmap` with bounded `resizeWidth`/`resizeHeight` so large mobile camera photos never blow up tab memory.
  - `POST /api/media/upload` enforces Firebase ID token auth, sliding-window rate limits (20 uploads/min per user), **magic-byte MIME verification** (JPEG/PNG/WebP/GIF only — blocks SVG/HTML), and chunks payloads > 700 KB into `/media/{mediaId}/chunks/{0..n-1}` (up to **4.5 MB** stored binary).
  - `GET /api/media/:mediaId` reassembles chunks with a single `db.getAll(...)` batch read (no single-field index requirement) and responds with `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: default-src 'none'; sandbox`.
  - Transparent inline fallback (per-photo budget capped under Firestore's 1 MiB document ceiling) when offline or signed out.
- **Starter Tier Cloud Run Optimizations:**
  - `--concurrency=60` maximizes request throughput on the single Starter Tier instance.
  - `sendJsonGzip()` compresses `GET /api/public-feed` from **~101 KB → 11.5 KB** (~88.6% smaller).
  - `_meta/migrations` sentinel skips scanning all 11 collections on cold starts.
- **Security Rules (`firestore.rules`):**
  - Default-deny, auth-gated client queries, immutable comment parent ACL fields, owner-only `users_private`, server-only `/media/**`, `/_meta/**`, `/game_scores`, and `/notifications` creation, exact `+1`/`-1` UID-set counters, and `isValidImageUrl` matching both `/api/media/*` and external/inline bounds.
  - Linted with `@firebase/eslint-plugin-security-rules` and audited with Antigravity's independent `firebase-rules-auditor` subagent (**4/5**).

### Repository Layout

```text
├── server.js                      # Express 5 API, seeding, gzip feed, chunked HD media, Maps proxy, SPA fallback
├── firestore.rules                # Hardened Firestore security rules (google-plus-db)
├── firebase-blueprint.json        # Collection schemas & access model reference
├── firebase-applet-config.json    # Firebase Web App config (projectId, databaseId)
├── index.html                     # SEO, OpenGraph, Twitter Card & JSON-LD metadata
├── public/                        # og-image.jpg, twitter-image.jpg, manifest, robots.txt, sitemap.xml
├── docs/screenshots/              # Live Playwright desktop & mobile screenshots (ignored by .gcloudignore)
└── src/
    ├── App.tsx                    # Dual-era shell, routing, auth, live Firestore sync & modals
    ├── components/ErrorBoundary.tsx
    ├── lib/
    │   ├── firebase.ts            # Firebase SDK initialization & error formatting
    │   └── mediaUpload.ts         # Bounded HD image decode, GIF preservation & chunked upload client
    ├── styles/gplus.css           # Design tokens, dual-era themes, responsive topbar/drawer & <dialog> shell
    ├── types/gplus.ts             # Shared domain types
    └── features/
        ├── stream/                # Stream, PostComposerDialog, PostCard, Reshare, Ripples, What's Hot, Search
        ├── circles-profile/       # Orbit Rings, Checklist Matrix, Profiles, Brand Pages, Badge Embed, Takeout
        ├── communities-collections/ # Communities, Collections, Events (+ .ics & Party Mode), Discover, Sparks
        ├── photos-creative/       # Cloud Albums, Auto-Backup, Creative Kit, Auto Enhance, Auto Awesome
        ├── hangouts-arcade/       # Hangouts On Air, Huddle Dock, Mr. Jingles, 3 Canvas Arcade Games
        └── local-maps/            # Google Maps panel, Zagat Scoreboard & Review Dialog
```

---

## 🚀 How to Build & Deploy This with Google Antigravity Apps

This entire project was designed, built, audited, browser-tested, and deployed inside **[Google Antigravity Apps](https://antigravity.google/docs/apps/)** — without manually configuring servers or opening the Google Cloud console.

### What is Antigravity Apps?

Antigravity Apps turns a prompt inside a **Remote Agents** session into a live, shareable HTTPS web app backed by:
- **Google Cloud Run** hosting (with optional free custom `<subdomain>.cloud.run` domains)
- **Cloud Firestore** (or **Firebase SQL Connect** PostgreSQL) with scoped security rules
- **Firebase Authentication** (Google Sign-In with automatic redirect domain authorization)
- Optional connected **Google Maps Platform** Demo Keys and end-user **Google Workspace APIs**

### Where It Runs

Available in **Remote Agents** across:
- **Antigravity App** (switch the runtime selector from `This Computer` to `Remote`)
- **Web** (`antigravity.google.com`)
- **Antigravity Mobile** (Android, iOS, and iPadOS)
- **Antigravity CLI** (`agy --remote-agent`)

*(Requires a personal Google Account on Google AI Pro or Google AI Ultra. Starter Tier eligibility depends on account/region; otherwise you can deploy to any billed Google Cloud project.)*

### Step-by-Step: How This App Was Built

1. **Start a Remote Agents session & connect Google Cloud**
   - Switch to **Remote** in the Antigravity App (or run `agy --remote-agent`).
   - When prompted, connect **Google Cloud: Antigravity Apps** using the **same personal Google Account** signed in to Antigravity (via the in-chat card, the **Apps** sidecar on desktop/web, or `/plugin` in CLI).
   - Confirm the Terms of Service prompt — eligible accounts automatically receive a **No-cost Starter Tier** project with no credit card required.

2. **Build in parallel with `/swarm` and a clear prompt**
   This app started with a prompt asking Antigravity to plan and use `/swarm` to build every classic Google+ feature across parallel domain workers:

   ```text
   /swarm Build a full-featured classic Google+ rebuild (dual 2012 Classic / 2015 Material
   Redesign era toggle, Circles orbit rings + checkbox matrix, Home Stream with rich
   multi-photo composer, Ripples SVG graph, Communities, Collections, Events with .ics &
   Party Mode, Photos with Creative Kit / Auto Enhance / Auto Awesome, Hangouts On Air,
   Huddle Messenger, Mr. Jingles notifications, 3 HTML5 Canvas arcade games, Profiles,
   Brand Pages, Badge Embed, and Google Takeout). Use Cloud Firestore + Firebase Auth
   (Google Sign-In), audit firestore.rules to >= 4/5 before deploying, deploy live to
   Google Cloud Run, and test every screen live in /browser on desktop and mobile.
   ```

3. **Polish, audit & verify with Antigravity workflows**
   - **Security Rules Auditing:** Spawned independent read-only `firebase-rules-auditor` runs after every rule change, revising `firestore.rules` until scoring **4/5+** before releasing to `cloud.firestore/google-plus-db`.
   - **SEO & Social Cards:** Generated OpenGraph (`1200×630`) and Twitter Card (`1200×675`) assets plus JSON-LD, `robots.txt`, `sitemap.xml`, and `manifest.webmanifest`.
   - **Multi-Team Live QA (`/goal` + `/swarm` + `/browser`):** Orchestrated **5 specialized QA teams** covering Stream, Profile/Circles, Communities/Events, Photos/Maps, and Hangouts/Arcade/Ops — catching real edge cases like unescaped XML `&` in SVG covers, scrollbar-induced mobile left-edge clipping on Huddle/Mr. Jingles, and a live `FileList` clearing bug in Auto-Backup.
   - **One-Command Cloud Run Deploy:** Antigravity packages the prebuilt app (`dist/` + pruned `node_modules/` + `server.js`) and deploys directly to Cloud Run (`--no-build`) with HTTPS and Firebase Auth redirect URIs configured automatically.

4. **Deploy Your Own Fork from Remote Agents**
   1. Fork [`codercatdev/gplus-classic`](https://github.com/codercatdev/gplus-classic) on GitHub.
   2. Open a **Remote Agents** conversation in Antigravity and attach your forked repository as a project resource.
   3. Ask Antigravity: *"Set up Firebase Auth, a Cloud Firestore database, and deploy this repo to Google Cloud Run (and suggest a custom `.cloud.run` domain)."*
   4. Antigravity handles the Firebase Web App config, `firestore.rules` audit & release, Cloud Run deploy, and OAuth domain authorization in chat.

5. **No-Cost Starter Tier vs. Standard Google Cloud Billing**

   | Capability | No-Cost Starter Tier | Standard Google Cloud Billing |
   | :--- | :--- | :--- |
   | **Live apps (Cloud Run services)** | Up to **10 no-cost apps** per project (shared across supported Google tools) | Standard Google Cloud project quotas |
   | **Credit card required** | **No** (no billing account needed) | Yes (linked Cloud Billing account) |
   | **HTTPS URLs & `.cloud.run` domains** | Included | Included (plus third-party custom domains) |
   | **Scaling & deployment** | Single region, scales to zero, `1` max instance/service, no startup CPU boost, direct upload (`--no-build`) | Multi-region, full autoscaling, custom CPU/RAM, server-side container builds |
   | **Included backends** | Cloud Firestore, Firebase Auth (Google Sign-In), Firebase SQL Connect (PostgreSQL) | Cloud Firestore, Firebase Auth, and all Google Cloud APIs |
   | **Connected services** | Google Maps Platform (Maps Demo Keys) & select Workspace APIs (separate ToS/tiers) | Standard Google Maps Platform & Google Workspace APIs |

   > **Tip:** If your app outgrows Starter Tier (for example, to enable Cloud Run autoscaling above 1 instance, higher RAM/CPU, or full Google Maps Places/Geocoding server APIs), you can **upgrade in place** via chat or the Apps sidecar without redeploying.

---

## 💻 Local Development

### Prerequisites
- Node.js **22+**
- A Firebase project with **Google Sign-In** and a named **Cloud Firestore** database (`google-plus-db`) configured in `firebase-applet-config.json`

### Setup & Run

```bash
git clone https://github.com/codercatdev/gplus-classic.git
cd gplus-classic
npm install
```

Create a local `.env` file (excluded from Git & Cloud Run uploads via `.gitignore` / `.gcloudignore`):

```env
VITE_GOOGLE_MAPS_API_KEY=your_client_maps_key
GOOGLE_MAPS_API_KEY=your_server_maps_key
```

*(Maps keys are optional — without them, the **Local & Zagat** view renders a clean fallback alert while every other feature works normally.)*

Start the backend API server and Vite frontend dev server in two terminals:

```bash
# Terminal 1 — Express 5 API server (http://localhost:3001)
npm run server

# Terminal 2 — Vite dev server
npm run dev
```

### Production Build & Lint

```bash
# Lint Firestore security rules
npx eslint firestore.rules

# Type-check & build production bundle into dist/
npm run build

# Syntax-check and start production server (listens on 0.0.0.0:${PORT:-8080} on Cloud Run)
node --check server.js && npm start
```

> **Note on Starter Tier deploys:** Direct source uploads (`--no-build`) expect `dist/` to be prebuilt and runtime `node_modules/` present (`.gcloudignore` excludes `docs/`, `.env*`, and `.git/` while keeping `dist/` and `node_modules/`). Run `npm prune --omit=dev` right before uploading to keep the deployment lean.

---

## 🌐 Live Links & Notes

- **Production App:** https://gplus-classic-qs5gg256ta-ue.a.run.app
- **Source Repository:** https://github.com/codercatdev/gplus-classic
- **Antigravity Apps Docs:** https://antigravity.google/docs/apps/
- **Starter Tier Maps Note:** On this demo's billing-free Starter Tier project, server-side `/api/places/*` and `/api/geocode` requests currently return HTTP `403` until Maps APIs/billing are upgraded; the UI displays an honest `role="alert"` fallback banner rather than mocking location data.
