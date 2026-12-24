# 🎟️ UniTik — Campus Event & Ticketing Management System

![Version](https://img.shields.io/badge/Version-3.3_(Python_ML,_Fraud_Risk_%26_Go_Hub)-ff003c?style=for-the-badge)
![PHP](https://img.shields.io/badge/PHP_8.2-777BB4?style=for-the-badge&logo=php&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase_CLI-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)
![Go](https://img.shields.io/badge/Go-00ADD8?style=for-the-badge&logo=go&logoColor=white)
![Python](https://img.shields.io/badge/Python_3.11-3776AB?style=for-the-badge&logo=python&logoColor=white)

**Discover. Book. Validate.**  
UniTik is a zero-trust, polyglot campus ticketing and committee operations platform built to handle student event discovery, multi-tier seat reservations, unified Umbrella Fest Master QRs, cryptographic QR verification, automated SMTP pass delivery, hierarchical committee onboarding, live organizer analytics, Python ML fraud & turnout intelligence, and GoLang real-time telemetry, chat, and geofencing.

---

## 🏗️ System Architecture & Data Flow

The Next.js client never communicates directly with the database. All identity is managed via `HttpOnly` sessions with synchronizer `X-CSRF-Token` protection, and browser traffic routes cleanly through same-origin Next.js rewrites (`/api/*` → PHP BFF, `/radar/*` → Go Radar) so desktop and mobile LAN testing work without CORS friction:

* **Frontend (`Next.js 16 / Turbopack`):** Renders the Editorial Ticket Stub UI, Committee OS org chart and onboarding flows, unified Umbrella Fest wallet cards, live analytics & CSV/PDF exports, Python ML & Fraud Risk Watchlist panels, stateless client device fingerprinting (`X-Device-Fingerprint`), and checkpoint-aware live camera QR scanning.
* **Core BFF (`PHP 8.2 / PDO`):** Enforces zero-trust RBAC, CSRF tokens, sliding-window rate limiting, brute-force lockouts, HMAC-SHA256 QR signing, concurrency-safe `SELECT ... FOR UPDATE` seat bookings and fest entitlements on PostgreSQL, post-commit ML fraud scoring with graceful PHP fallback (`ml_client.php`), RFC-4180 formula-safe CSV exports, and PHPMailer SMTP delivery.
* **Pass & ML Engine (`Python 3.11` on `:8001`):** Loosely coupled microservice with a slim HTTP dispatcher (`app.py`) delegating to the Pillow PNG compositor (`renderer.py`, `theme.py`, `helpers.py`) and an isolated `ml/` domain package (`/ml/fraud-score` using `scikit-learn` `IsolationForest` with pure-Python z-score fallback, `/ml/turnout-predict` for turnout & gate staffing forecasts, and `/ml/surge-pricing` for bounded `0.90x–1.50x` dynamic pricing guidance).
* **Real-Time Radar, Chat & GPS Hub (`Go` on `:8002`):** High-concurrency Goroutine service refactored into loosely coupled `internal/` packages (`realtime`, `telemetry`, `chat`, `gps`, `transport`) wired via a 1-method `Broadcaster` interface in a slim `main.go` composition root. Handles lock-free atomic gate & booking telemetry (`/ingest`, `/metrics`), WebSocket rooms (`/ws`) and HTTP fallbacks (`/chat/history`, `/chat/send`) for Organizer/Committee/Venue chat and broadcast alerts, plus Haversine geofenced GPS attendance tracking (`/gps/ping`, `/gps/active`).
* **Database & Migrations (`Supabase PostgreSQL` + `Supabase CLI`):** Managed schema versioned via ordered SQL migrations in `supabase/migrations/` (`0001`–`0008`), replacing manual SQL Editor edits.

---

## 📋 Project Milestones

### Phase 1 — Core Zero-Trust Ticketing
| Milestone | Scope & Deliverables | Status |
| :--- | :--- | :---: |
| **Milestone 1** | Zero-trust split-table authentication (`students` vs. `organizers`), `HttpOnly` session cookies, CORS whitelist, and login/signup flows | ✔️ |
| **Milestone 2** | Relational event publishing and discovery feed with `venues` resolution, ownership checks (`can_manage`), and event CRUD | ✔️ |
| **Milestone 3** | Student ticket wallet with QR pass generation, white quiet-zone framing, and fullscreen Gate View modal | ✔️ |
| **Milestone 4** | Student-to-organizer elevation pipeline with ID card upload, pending queue, and super-admin approval/rejection | ✔️ |
| **Milestone 5** | Editorial Ticket Stub UI system across all routes and deduplicated in-memory `AuthProvider` session state | ✔️ |
| **Milestone 6** | Super-admin user directory with role filters, search, and live organizer-to-admin privilege toggling | ✔️ |
| **Milestone 7** | Dedicated camera and manual `/scan` gate scanner with atomic `scan_status` claims and `gate_scan_logs` audit trail | ✔️ |
| **Milestone 8** | 3NF multi-tier ticketing (`ticket_tiers`) and PDO row-locked (`SELECT ... FOR UPDATE`) concurrency-safe seat booking | ✔️ |
| **Milestone 9** | HMAC-SHA256 cryptographic QR token signing (`UT1.<CODE>.<SIG>`) and tamper-proof signature verification in `scan.php` | ✔️ |
| **Milestone 10** | Automated transactional email pass delivery and on-demand pass resending via PHPMailer SMTP + embedded QR PNGs | ✔️ |
| **Milestone 11** | Python `Engine` microservice (`microservices/engine/`) for compositing high-DPI downloadable PNG ticket stubs | ✔️ |
| **Milestone 12** | GoLang `Radar` microservice (`microservices/radar/`) for real-time gate telemetry, velocity tracking, and live admin monitoring | ✔️ |
| **Milestone 13** | Brute-force login lockout (`failed_login_attempts` + `locked_until`), synchronizer CSRF enforcement (`X-CSRF-Token`), and sliding-window rate limiting | ✔️ |
| **Milestone 14** | Campus email 6-digit SMTP OTP & `roll_number` verification (`is_verified`) plus self-service password reset (`last_password_change_at`) | ✔️ |

### Phase 2 — Committee OS, Umbrella Fests & Governance
| Milestone | Scope & Deliverables | Status |
| :--- | :--- | :---: |
| **Milestone 15** | **Committee OS:** Teacher-owned committees, multi-dept VCPs, 7-day PHPMailer invite links, auto-register/promote onboarding, and committee-wide `/scan` | ✔️ |
| **Milestone 16** | **Umbrella Fest Passes:** Parent/child fest events, single inclusive Master QR per student per fest (`ticket_entitlements`), auto Gate Pass, optional `team_name`, and checkpoint-aware `/scan` | ✔️ |
| **Milestone 17** | **Dept Schedules & Geofenced Attendance:** Core/Head tasks & meetings plus hybrid GPS Haversine + 4-digit room PIN + manual override attendance | ✔️ |
| **Milestone 18** | **PR College Blacklisting:** Canonical `colleges` table, OTP-locked `students.college_id`, PR/Core blacklist manager, silent feed filtering, and `403` booking gate | ✔️ |

### Phase 3 — Scale, Analytics, ML & Real-Time Operations
| Milestone | Scope & Deliverables | Status |
| :--- | :--- | :---: |
| **Milestone 19** | Student ticket cancellation, atomic seat release back to `ticket_tiers`, and automated FIFO waitlist promotion | ✔️ |
| **Milestone 20** | Event discovery search bar, `category_tags` filtering, date sorting, and debounced `page_views` analytics tracking | ✔️ |
| **Milestone 21** | Organizer live event analytics dashboard (`EventAnalyticsPanel`) with SVG conversion rings, tier revenue, 30-day velocity, and RFC-4180 CSV / print-ready PDF roster export | ✔️ |
| **Milestone 22** | **Python ML & Fraud Risk Desk:** Supabase CLI migration workflow (`0001`–`0008`), stateless browser device fingerprinting (`X-Device-Fingerprint`), `scikit-learn` `IsolationForest` fraud scoring (`fraud_risk_score`, `fraud_flags`), predictive turnout & surge pricing (`ml_insights.php`), and Suspicious Booking Watchlist with device clustering & review workflow (`fraud_risk.php`) | ✔️ |
| **Milestone 23** | **Offline Gate Queue & Go Real-Time Hub:** GoLang `:8002` WebSocket Chat/Broadcast Alerts + Haversine GPS hub wired into `npm run dev:all` & loosely coupled domain refactor of both `engine/` and `radar/` *(Commit 1 + refactor complete)*; **next:** IndexedDB offline `/scan` sync queue, Web Audio/haptic feedback, and Live Ops Chat UI | 🔄 |
| **Milestone 24** | **Production Hardening & Deployment:** Vercel frontend deployment, production PHP-FPM/Nginx BFF, Supabase connection pooling, minor polish fixes (`favicon.svg`, isolated ML/risk refresh effects), and automated E2E tests | ❌ |

---

## 📂 Directory Structure

```text
UniTik/
├── backend/
│   ├── admin/                  # Super-admin user directory, role assignment, and Fraud Risk Watchlist API (`fraud_risk.php`)
│   ├── applications/           # Organizer request pipeline and ID card processing
│   ├── assets/                 # System images and generated assets
│   ├── committee/              # Committee OS CRUD, multi-dept VCPs, 7-day invites, schedules, geofencing, and college blacklisting
│   ├── core/                   # PDO DB connection, Security (CORS/Sessions/CSRF/Rate Limit), Python ML bridge (`ml_client.php`), OTP & PHPMailer
│   ├── events/                 # Event/Fest/Sub-Event CRUD, tier sync, live analytics (`analytics.php`), CSV export (`export_roster.php`), and ML insights (`ml_insights.php`)
│   ├── tickets/                # Transactional Master QR booking + post-commit fraud scoring (`book.php`), cancellation/waitlist, SMTP delivery, PNG proxy & checkpoint scan
│   └── uploads/                # Local storage for uploaded organizer ID cards
├── docs/
│   ├── diagrams/               # UML, ERD, and System Architecture Diagrams
│   └── schema.sql              # Reference full DDL snapshot (superseded by `supabase/migrations/` for live pushes)
├── frontend/
│   ├── app/                    # Next.js App Router (Editorial Ticket Stub UI)
│   │   ├── admin/              # Super-admin approval queue, user directory, and Live Radar tab
│   │   ├── apply/              # Student-to-organizer application form
│   │   ├── committee/          # Committee OS Org Chart, department CRUD, schedules, blacklist, invite desk, and roster
│   │   ├── dashboard/          # Account pass overview, first-login setup, college lock, OTP verification, and workspace links
│   │   ├── events/             # Organizer Schedule Builder + Live Analytics, Python ML & Fraud Risk tab
│   │   ├── invite/             # Single-use committee invitation preview, signup & role-upgrade route
│   │   ├── login/              # Session sign-in and self-service OTP password reset flow
│   │   ├── scan/               # Event-wise Scanner Hub and checkpoint-locked live camera/manual cryptographic gate scanner
│   │   ├── signup/             # Student account registration with campus roll number & canonical college
│   │   └── wallet/             # Grouped fest discovery, Master Fest QR cards, team booking, waitlist, email & PNG download
│   ├── components/             # Shared UI (`Navbar`, `TicketEventCard`, `PasswordInput`, `CommitteeDiagram`, `EventDiscoveryBar`, `DepartmentSchedulesPanel`, `EventAnalyticsPanel`, `MlInsightsAndRiskPanel`)
│   ├── lib/                    # API fetch wrapper (`api.ts`), `AuthProvider` (`auth-context.tsx`), stateless device fingerprinting (`device-fingerprint.ts`), and logger
│   ├── scripts/                # Styled 4-service local dev stack banner (`banner.mjs`)
│   └── next.config.ts          # Pinned `turbopack.root`, LAN + `*.trycloudflare.com` dev origins, and `/api/*` + `/radar/*` proxy rewrites
├── microservices/
│   ├── engine/                 # Python 3.11 Pass & ML Microservice (:8001)
│   │   ├── app.py              # Slim HTTP server & route dispatcher
│   │   ├── renderer.py         # Pillow high-DPI PNG ticket stub compositor
│   │   ├── theme.py            # Pass typography & color tokens
│   │   ├── helpers.py          # QR & layout helpers for Pillow rendering
│   │   ├── requirements.txt    # Python dependencies (`pillow`, `scikit-learn`, `numpy`)
│   │   └── ml/                 # Loosely coupled ML domain package
│   │       ├── __init__.py     # Public ML facade & backend detection (`ML_BACKEND`)
│   │       ├── coerce.py       # Shared type-safe numeric & boolean coercers
│   │       ├── fraud.py        # `IsolationForest` + z-score booking fraud scorer
│   │       ├── turnout.py      # Weighted velocity turnout & gate staffing forecaster
│   │       └── surge.py        # Bounded 0.90x–1.50x dynamic surge pricing engine
│   └── radar/                  # GoLang Real-Time Chat, GPS & Gate Radar Microservice (:8002)
│       ├── go.mod              # Module `unitik/radar`
│       ├── go.sum              # Dependency checksums (`gorilla/websocket`)
│       ├── main.go             # Composition root (~40 lines): wires dependencies & starts HTTP server
│       └── internal/           # Loosely coupled domain & transport packages
│           ├── realtime/
│           │   └── hub.go      # WebSocket rooms, clients & read/write pumps (`Broadcaster`)
│           ├── telemetry/
│           │   └── service.go  # Lock-free atomic counters & 50-event ring buffer
│           ├── chat/
│           │   └── service.go  # Room history, message sequencing & broadcast alert rules
│           ├── gps/
│           │   └── service.go  # Haversine distance calculator & 15m TTL geofence presence store
│           └── transport/
│               ├── middleware.go # Origin allowlist, CORS wrapper & JSON response helper
│               └── handlers.go   # Isolated `ServeMux` HTTP & WebSocket route handlers
├── supabase/
│   ├── config.jsonc            # Supabase CLI project configuration
│   └── migrations/             # Ordered versioned PostgreSQL migrations (`0001_base_schema.sql` → `0008_m22_fraud_ml.sql`)
├── composer.json               # PHP dependency manifest (`phpmailer`, `endroid/qr-code`)
├── package.json                # Root dev tooling (`supabase` CLI)
└── vendor/                     # Installed PHP dependencies
```

---

## 🛠️ Local Development Setup

### Prerequisites
* **XAMPP** (Apache + PHP 8.2 with `pdo_pgsql` and `curl` enabled)
* **Node.js 20+** & **npm**
* **Python 3.11+** (`pip install -r microservices/engine/requirements.txt` + `scikit-learn numpy` — `ml/fraud.py` also degrades cleanly to pure-Python stdlib if `scikit-learn` is absent)
* **Go 1.22+** (used for the `:8002` WebSocket Chat, GPS & Radar microservice)

### 1. Database & Supabase CLI Migrations
Schema changes are version-controlled under `supabase/migrations/` (`0001` through `0008`) using the Supabase CLI installed at the repo root:

```powershell
# Install root Supabase CLI dev dependency
npm install

# Authenticate and link to your Supabase project
npx supabase login
npx supabase link --project-ref <your-project-ref>

# Check sync status and push pending migrations
npx supabase migration list --remote
npx supabase db push --dry-run --remote
npx supabase db push --remote
```

For future milestones, generate new migrations instead of editing SQL directly in the dashboard:

```powershell
npx supabase migration new <migration_name>
```

*(Note: `docs/schema.sql` is kept as a reference snapshot of M1–M20; `supabase/migrations/` is the live source of truth.)*

### 2. Core BFF API (PHP / Apache)
1. Place the `UniTik` repo inside your local XAMPP `htdocs` directory (`C:\xampp\htdocs\UniTik`).
2. Install PHP dependencies if `vendor/` is missing:
   ```powershell
   composer install
   ```
3. Copy `.env.example` to `.env` and populate your Supabase PostgreSQL credentials, HMAC secret key, and SMTP configuration.
4. Start **Apache** in the XAMPP Control Panel (listening on port `80`).

### 3. Prepare Microservices (First Run Only)
```powershell
# Python Pass & ML Engine (:8001)
pip install pillow scikit-learn numpy

# GoLang WebSocket Chat, GPS & Gate Radar (:8002)
cd microservices/radar
go mod tidy
```

### 4. Launch the Full Polyglot Stack (One Command)
With XAMPP Apache running, launch **Next.js (`:3000`)**, **Python Pass + ML Engine (`:8001`)**, and **Go Chat & Radar (`:8002`)** together in parallel from `frontend/`:

```powershell
cd frontend
npm install
npm run dev:all
```

* **Desktop:** `http://localhost:3000`
* **Mobile (Same Wi-Fi LAN):** `http://<your-lan-ip>:3000` (auto-detected by `next.config.ts`, with `/api/*` and `/radar/*` proxied automatically over the same origin)
* **Health Checks:**
  * Python Engine + ML: `http://127.0.0.1:8001/health`
  * Go Radar + WebSockets + GPS: `http://127.0.0.1:8002/health` (or `http://localhost:3000/radar/health`)