# 🎟️ UniTik — Campus Event & Ticketing Management System

![Version](https://img.shields.io/badge/Version-2.5_(Zero_Trust_OTP_&_Lockout)-ff003c?style=for-the-badge)
![PHP](https://img.shields.io/badge/PHP_8.2-777BB4?style=for-the-badge&logo=php&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Go](https://img.shields.io/badge/Go-00ADD8?style=for-the-badge&logo=go&logoColor=white)
![Python](https://img.shields.io/badge/Python_3.11-3776AB?style=for-the-badge&logo=python&logoColor=white)

**Discover. Book. Validate.**  
UniTik is a zero-trust campus ticketing platform built to handle student event discovery, multi-tier seat reservations, cryptographic QR verification, automated SMTP pass delivery, organizer governance, and real-time gate telemetry.

---

## 🏗️ System Architecture & Data Flow

The Next.js client never communicates directly with the database. All identity is managed via `HttpOnly` sessions, and all transactions are routed through a hardened PHP/PDO Backend-For-Frontend (BFF):

* **Frontend (`Next.js`):** Renders the Editorial Ticket Stub UI, manages client session state via `AuthProvider`, and handles live camera QR scanning.
* **Core BFF (`PHP 8.2 / PDO`):** Enforces RBAC, validates HMAC-SHA256 QR tokens, executes concurrency-safe `SELECT ... FOR UPDATE` seat bookings on PostgreSQL, and dispatches SMTP passes.
* **Pass Engine (`Python 3.11`):** Dedicated microservice running on `:8001` that composites high-DPI downloadable PNG ticket stubs via Pillow.
* **Gate Radar (`Go`):** Lock-free atomic telemetry service running on `:8002` for real-time gate scan velocity tracking and live admin monitoring.

---

## 📋 Project Milestones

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
| **Milestone 13** | Brute-force login lockout (`failed_login_attempts`), CSRF token enforcement, and IP/session rate limiting on auth and booking routes | ✔️ |
| **Milestone 14** | Campus email OTP and `roll_number` verification (`is_verified`) plus self-service password reset (`last_password_change_at`) | ✔️ |
| **Milestone 15** | Student ticket cancellation, atomic seat release back to `ticket_tiers`, and automated FIFO waitlist promotion | ❌ |
| **Milestone 16** | Event discovery search bar, `category_tags` filtering, date sorting, and debounced `page_views` analytics tracking | ❌ |
| **Milestone 17** | Organizer live event analytics dashboard with tier revenue, check-in conversion rates, and CSV/PDF attendee roster export | ❌ |
| **Milestone 18** | Booking device fingerprinting (`booking_device`), `fraud_risk_score` heuristics, and suspicious activity flags on `/admin` | ❌ |
| **Milestone 19** | Offline-capable gate scanner queue with IndexedDB sync for spotty campus Wi-Fi plus audio/haptic scan feedback | ❌ |
| **Milestone 20** | Production deployment hardening (Vercel frontend, production PHP-FPM/Nginx BFF, Supabase connection pooling, and automated E2E tests) | ❌ |

---

## 📂 Directory Structure

```text
UniTik/
├── backend/
│   ├── admin/              # Super-admin user directory and role assignment endpoints
│   ├── applications/       # Organizer request pipeline and ID card processing
│   ├── assets/             # System images and generated assets
│   ├── core/               # PDO DB connection, Security (CORS/Sessions/RBAC), and PHPMailer
│   ├── events/             # Event creation, tier sync, updates, and chronological feeds
│   ├── tickets/            # Transactional booking, SMTP pass delivery, PNG proxy, and gate scanning
│   └── uploads/            # Local storage for uploaded organizer ID cards
├── docs/
│   └── diagrams/           # UML, ERD, and System Architecture Diagrams
├── frontend/
│   ├── app/                # Next.js App Router (Editorial Ticket Stub UI)
│   │   ├── admin/          # Super-admin approval queue, user directory, and Live Radar tab
│   │   ├── apply/          # Student-to-organizer application form
│   │   ├── dashboard/      # Account pass overview and workspace links
│   │   ├── events/         # Organizer event and multi-tier management desk
│   │   ├── login/          # Session sign-in form
│   │   ├── scan/           # Live camera and manual cryptographic gate QR scanner
│   │   ├── signup/         # Student account registration
│   │   └── wallet/         # Student tier selector, live-synced QR wallet, email & PNG download
│   ├── components/         # Shared UI components (Navbar, TicketEventCard)
│   └── lib/                # API fetch wrapper (`api.ts`) and `AuthProvider` (`auth-context.tsx`)
├── microservices/
│   ├── engine/             # Python 3.11 + Pillow high-DPI PNG ticket stub compositor (:8001)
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
Open three separate terminal sessions to start the Next.js client and background microservices:

```bash
# 1. Next.js Frontend (:3000)
cd frontend && npm install && npm run dev
```

```bash
# 2. Python Pass Engine (:8001)
cd microservices/engine && pip install -r requirements.txt && python app.py
```

```bash
# 3. GoLang Radar Telemetry (:8002)
cd microservices/radar && go run main.go
```
