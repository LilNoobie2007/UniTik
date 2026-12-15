# 🎟️ UniTik — Campus Event & Ticketing Management System

![Version](https://img.shields.io/badge/Version-3.1_(Discovery_Search_&_View_Analytics)-ff003c?style=for-the-badge)
![PHP](https://img.shields.io/badge/PHP_8.2-777BB4?style=for-the-badge&logo=php&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Go](https://img.shields.io/badge/Go-00ADD8?style=for-the-badge&logo=go&logoColor=white)
![Python](https://img.shields.io/badge/Python_3.11-3776AB?style=for-the-badge&logo=python&logoColor=white)

**Discover. Book. Validate.**  
UniTik is a zero-trust campus ticketing and committee operations platform built to handle student event discovery, multi-tier seat reservations, unified Umbrella Fest Master QRs, cryptographic QR verification, automated SMTP pass delivery, hierarchical committee onboarding, organizer governance, and real-time gate telemetry.

---

## 🏗️ System Architecture & Data Flow

The Next.js client never communicates directly with the database. All identity is managed via `HttpOnly` sessions with synchronizer `X-CSRF-Token` protection, and all transactions are routed through a hardened PHP/PDO Backend-For-Frontend (BFF):

* **Frontend (`Next.js`):** Renders the Editorial Ticket Stub UI, Committee OS org chart and onboarding flows, unified Umbrella Fest wallet cards, deduplicated `AuthProvider` state, and checkpoint-aware live camera QR scanning.
* **Core BFF (`PHP 8.2 / PDO`):** Enforces RBAC, CSRF tokens, rate limiting, brute-force lockouts, HMAC-SHA256 QR signing, concurrency-safe `SELECT ... FOR UPDATE` seat bookings and fest entitlements on PostgreSQL, and PHPMailer SMTP delivery.
* **Pass Engine (`Python 3.11`):** Dedicated microservice running on `:8001` that composites high-DPI downloadable PNG ticket stubs via Pillow.
* **Gate Radar (`Go`):** Lock-free atomic telemetry service running on `:8002` for real-time gate scan velocity tracking and live admin monitoring.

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

### Phase 3 — Scale, Analytics & Production Hardening
| Milestone | Scope & Deliverables | Status |
| :--- | :--- | :---: |
| **Milestone 19** | Student ticket cancellation, atomic seat release back to `ticket_tiers`, and automated FIFO waitlist promotion | ✔️ |
| **Milestone 20** | Event discovery search bar, `category_tags` filtering, date sorting, and debounced `page_views` analytics tracking | ✔️ |
| **Milestone 21** | Organizer live event analytics dashboard with tier revenue, check-in conversion rates, and CSV/PDF attendee roster export | ❌ |
| **Milestone 22** | Booking device fingerprinting (`booking_device`), `fraud_risk_score` heuristics, and suspicious activity flags on `/admin` | ❌ |
| **Milestone 23** | Offline-capable gate scanner queue with IndexedDB sync for spotty campus Wi-Fi plus audio/haptic scan feedback | ❌ |
| **Milestone 24** | Production deployment hardening (Vercel frontend, production PHP-FPM/Nginx BFF, Supabase connection pooling, and automated E2E tests) | ❌ |

---

## 📂 Directory Structure

```text
UniTik/
├── backend/
│   ├── admin/              # Super-admin user directory and role assignment endpoints
│   ├── applications/       # Organizer request pipeline and ID card processing
│   ├── assets/             # System images and generated assets
│   ├── committee/          # Committee OS CRUD, multi-dept VCPs, 7-day invites, and roster RBAC
│   ├── core/               # PDO DB connection, Security (CORS/Sessions/CSRF/Rate Limit), OTP & PHPMailer
│   ├── events/             # Standalone, Umbrella Fest, sub-event, team config, tier sync, and committee linking
│   ├── tickets/            # Transactional Master QR booking, entitlements, SMTP pass delivery, PNG proxy & checkpoint scan
│   └── uploads/            # Local storage for uploaded organizer ID cards
├── docs/
│   ├── diagrams/           # UML, ERD, and System Architecture Diagrams
│   └── schema.sql          # Master 3NF PostgreSQL / Supabase DDL schema
├── frontend/
│   ├── app/                # Next.js App Router (Editorial Ticket Stub UI)
│   │   ├── admin/          # Super-admin approval queue, user directory, and Live Radar tab
│   │   ├── apply/          # Student-to-organizer application form
│   │   ├── committee/      # Committee OS Org Chart, department CRUD, invite desk, and roster
│   │   ├── dashboard/      # Account pass overview, OTP verification, and workspace links
│   │   ├── events/         # Organizer standalone, Umbrella Fest, sub-event, and team publisher desk
│   │   ├── invite/         # Single-use committee invitation preview, signup & role-upgrade route
│   │   ├── login/          # Session sign-in and self-service OTP password reset flow
│   │   ├── scan/           # Checkpoint-aware live camera and manual cryptographic gate QR scanner
│   │   ├── signup/         # Student account registration with campus roll number
│   │   └── wallet/         # Grouped fest discovery, Master Fest QR cards, team booking, email & PNG download
│   ├── components/         # Shared UI components (Navbar, TicketEventCard, PasswordInput, CommitteeDiagram, EventDiscoveryBar, DepartmentSchedulesPanel)
│   ├── lib/                # API fetch wrapper (`api.ts`) and `AuthProvider` (`auth-context.tsx`)
│   └── scripts/            # Styled local dev stack banner (`banner.mjs`)
├── microservices/
│   ├── engine/             # Modular Python 3.11 + Pillow PNG compositor (app.py, renderer.py, theme.py, helpers.py) (:8001)
│   └── radar/              # GoLang lock-free atomic gate & booking telemetry service (:8002)
└── vendor/                 # PHP dependencies (PHPMailer, endroid/qr-code)
```

---

## 🛠️ Local Development Setup

### 1. Database Setup
Run `docs/schema.sql` in the **Supabase SQL Editor** to create all tables, Row Level Security (RLS) policies, foreign key constraints, and indexes.

### 2. Core BFF API (PHP / Apache)
1. Place the `UniTik` root folder inside your local XAMPP `htdocs` directory (`C:\xampp\htdocs\UniTik`).
2. Install PHP dependencies if `vendor/` is missing:
   ```bash
   composer install
   ```
3. Copy `.env.example` to `.env` and populate your Supabase PostgreSQL credentials, HMAC secret key, and SMTP configuration.

### 3. Frontend & Microservices
Start XAMPP Apache, then launch the frontend and Python Pass Engine together from one terminal:

```bash
# Next.js Frontend (:3000) + Python Pass Engine (:8001)
cd frontend && npm install && npm run dev:all
```

```bash
# Optional: GoLang Radar Telemetry (:8002)
cd microservices/radar && go run main.go
```