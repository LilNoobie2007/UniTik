-- ============================================================================
-- UniTik Master Database Schema (PostgreSQL / Supabase)
-- Architecture: Split-Table Zero-Trust RBAC & Multi-Tier Ticketing (3NF)
-- ============================================================================

-- 1. Students Cohort Table
CREATE TABLE IF NOT EXISTS public.students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    roll_number VARCHAR(50),
    is_verified BOOLEAN DEFAULT FALSE,
    account_status VARCHAR(20) DEFAULT 'Active',
    failed_login_attempts INTEGER DEFAULT 0,
    last_password_change_at TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Organizers & Super-Admin Table
-- Note: Super-Admin privileges are granted when account_status = 'admin'
CREATE TABLE IF NOT EXISTS public.organizers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    committee_name VARCHAR(100) DEFAULT 'General',
    account_status VARCHAR(20) DEFAULT 'Active',
    failed_login_attempts INTEGER DEFAULT 0,
    last_password_change_at TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 3. Campus Venues Directory
CREATE TABLE IF NOT EXISTS public.venues (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    venue_name VARCHAR(200) NOT NULL,
    location_details TEXT,
    venue_url TEXT,
    max_capacity INTEGER NOT NULL DEFAULT 200
);

-- 4. Published Campus Events
CREATE TABLE IF NOT EXISTS public.events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organizer_id UUID REFERENCES public.organizers(id) ON DELETE CASCADE,
    venue_id UUID REFERENCES public.venues(id) ON DELETE SET NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    ticket_price NUMERIC(10, 2) DEFAULT 0.00,
    image_url TEXT,
    max_tickets_per_user INTEGER NOT NULL DEFAULT 5 CHECK (max_tickets_per_user BETWEEN 1 AND 10),
    event_date TIMESTAMPTZ NOT NULL,
    status VARCHAR(30) DEFAULT 'published',
    page_views INTEGER DEFAULT 0,
    category_tags VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 5. 3NF Multi-Tier Ticket Pools
CREATE TABLE IF NOT EXISTS public.ticket_tiers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL,
    price NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (price >= 0),
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    sort_order SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (event_id, name)
);

ALTER TABLE public.ticket_tiers ENABLE ROW LEVEL SECURITY;

-- 6. Cryptographic Student Tickets
CREATE TABLE IF NOT EXISTS public.tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    tier_id UUID REFERENCES public.ticket_tiers(id) ON DELETE RESTRICT,
    ticket_hash VARCHAR(128) NOT NULL UNIQUE,
    scan_status BOOLEAN DEFAULT FALSE,
    booking_device VARCHAR(100),
    fraud_risk_score NUMERIC(5, 2) DEFAULT 0.00,
    issued_at TIMESTAMPTZ DEFAULT now()
);

-- 7. Immutable Gate Validation Audit Logs
CREATE TABLE IF NOT EXISTS public.gate_scan_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID REFERENCES public.tickets(id) ON DELETE CASCADE,
    scanned_at TIMESTAMPTZ DEFAULT now(),
    gate_identifier VARCHAR(100) NOT NULL,
    scan_result VARCHAR(50) NOT NULL
);

-- 8. Student-to-Organizer Elevation Pipeline
CREATE TABLE IF NOT EXISTS public.organizer_applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    corporate_details TEXT NOT NULL,
    id_card_path VARCHAR(512) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by UUID REFERENCES public.organizers(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Enforce a single active pending request per student
CREATE UNIQUE INDEX IF NOT EXISTS organizer_applications_one_pending
    ON public.organizer_applications (user_id)
    WHERE status = 'pending';

-- Performance & Concurrency Indexes
CREATE INDEX IF NOT EXISTS idx_ticket_tiers_event_id
    ON public.ticket_tiers (event_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_tickets_tier_id
    ON public.tickets (tier_id);

CREATE INDEX IF NOT EXISTS idx_tickets_event_student
    ON public.tickets (event_id, student_id);

-- 9. Hashed 6-Digit Auth OTPs (Email Verification & Password Reset)
CREATE TABLE IF NOT EXISTS public.auth_otps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_kind VARCHAR(20) NOT NULL CHECK (account_kind IN ('student', 'organizer')),
    account_id UUID NOT NULL,
    email VARCHAR(255) NOT NULL,
    purpose VARCHAR(30) NOT NULL CHECK (purpose IN ('email_verify', 'password_reset')),
    code_hash VARCHAR(128) NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.auth_otps ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_auth_otps_lookup
    ON public.auth_otps (lower(email), purpose, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_otps_account
    ON public.auth_otps (account_id, purpose);

-- ============================================================================
-- Milestone 15: Committee OS (Hierarchy, Multi-Dept VCPs & Email Invites)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.committees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organizer_id UUID NOT NULL REFERENCES public.organizers(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    academic_year VARCHAR(30) NOT NULL DEFAULT '2026-27',
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.committee_departments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    committee_id UUID NOT NULL REFERENCES public.committees(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (committee_id, name)
);

CREATE TABLE IF NOT EXISTS public.committee_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    committee_id UUID NOT NULL REFERENCES public.committees(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    rank VARCHAR(20) NOT NULL CHECK (rank IN ('chairperson', 'director', 'vcp', 'head', 'member')),
    position_title VARCHAR(100),
    invited_by_kind VARCHAR(20) CHECK (invited_by_kind IN ('organizer', 'student')),
    invited_by_id UUID,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (committee_id, student_id)
);

CREATE TABLE IF NOT EXISTS public.committee_member_departments (
    member_id UUID NOT NULL REFERENCES public.committee_members(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES public.committee_departments(id) ON DELETE CASCADE,
    PRIMARY KEY (member_id, department_id)
);

CREATE TABLE IF NOT EXISTS public.committee_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    committee_id UUID NOT NULL REFERENCES public.committees(id) ON DELETE CASCADE,
    email VARCHAR(255) NOT NULL,
    rank VARCHAR(20) NOT NULL CHECK (rank IN ('chairperson', 'director', 'vcp', 'head', 'member')),
    position_title VARCHAR(100),
    department_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    invited_by_kind VARCHAR(20) NOT NULL CHECK (invited_by_kind IN ('organizer', 'student')),
    invited_by_id UUID NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS committee_id UUID REFERENCES public.committees(id) ON DELETE SET NULL;

ALTER TABLE public.committees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.committee_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.committee_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.committee_member_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.committee_invites ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_committees_organizer ON public.committees (organizer_id);
CREATE INDEX IF NOT EXISTS idx_committee_depts_committee ON public.committee_departments (committee_id);
CREATE INDEX IF NOT EXISTS idx_committee_members_student ON public.committee_members (student_id, status);
CREATE INDEX IF NOT EXISTS idx_committee_invites_lookup ON public.committee_invites (committee_id, lower(email));
CREATE INDEX IF NOT EXISTS idx_events_committee_id ON public.events (committee_id);    

-- ============================================================================
-- Milestone 16: Umbrella Fest Passes, Sub-Events & Team Registration
-- ============================================================================

ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS parent_event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS event_kind VARCHAR(20) NOT NULL DEFAULT 'standalone',
    ADD COLUMN IF NOT EXISTS team_mode VARCHAR(20) NOT NULL DEFAULT 'solo',
    ADD COLUMN IF NOT EXISTS team_min_size SMALLINT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS team_max_size SMALLINT NOT NULL DEFAULT 1;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'events_event_kind_check'
    ) THEN
        ALTER TABLE public.events
            ADD CONSTRAINT events_event_kind_check
            CHECK (event_kind IN ('standalone', 'fest', 'sub_event'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'events_team_mode_check'
    ) THEN
        ALTER TABLE public.events
            ADD CONSTRAINT events_team_mode_check
            CHECK (team_mode IN ('solo', 'team'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'events_team_size_check'
    ) THEN
        ALTER TABLE public.events
            ADD CONSTRAINT events_team_size_check
            CHECK (team_min_size >= 1 AND team_max_size >= team_min_size AND team_max_size <= 30);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.ticket_entitlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE,
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    tier_id UUID REFERENCES public.ticket_tiers(id) ON DELETE SET NULL,
    team_name VARCHAR(100),
    is_auto_gate BOOLEAN NOT NULL DEFAULT FALSE,
    scan_status BOOLEAN NOT NULL DEFAULT FALSE,
    scanned_at TIMESTAMPTZ,
    scanned_gate VARCHAR(100),
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (ticket_id, event_id)
);

ALTER TABLE public.gate_scan_logs
    ADD COLUMN IF NOT EXISTS entitlement_id UUID REFERENCES public.ticket_entitlements(id) ON DELETE SET NULL;

ALTER TABLE public.ticket_entitlements ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_events_parent_event_id ON public.events (parent_event_id);
CREATE INDEX IF NOT EXISTS idx_tickets_tier_id ON public.tickets (tier_id);
CREATE INDEX IF NOT EXISTS idx_ticket_entitlements_ticket ON public.ticket_entitlements (ticket_id);
CREATE INDEX IF NOT EXISTS idx_ticket_entitlements_event ON public.ticket_entitlements (event_id);
CREATE INDEX IF NOT EXISTS idx_ticket_entitlements_tier ON public.ticket_entitlements (tier_id);

ALTER TABLE public.tickets
    ADD COLUMN IF NOT EXISTS team_name VARCHAR(100);

ALTER TABLE public.students
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

ALTER TABLE public.students
    ALTER COLUMN roll_number DROP NOT NULL;

ALTER TABLE public.organizers
    ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;    

-- ============================================================================
-- MILESTONE 17: Department Schedules & Geofenced Attendance
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.committee_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    committee_id UUID NOT NULL REFERENCES public.committees(id) ON DELETE CASCADE,
    department_id UUID REFERENCES public.committee_departments(id) ON DELETE CASCADE,
    title VARCHAR(140) NOT NULL,
    description TEXT,
    room_location VARCHAR(120) NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    geofence_lat DOUBLE PRECISION,
    geofence_lng DOUBLE PRECISION,
    geofence_radius_m INTEGER NOT NULL DEFAULT 150,
    status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
    created_by_kind VARCHAR(20) NOT NULL,
    created_by_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_schedule_window CHECK (ends_at > starts_at),
    CONSTRAINT chk_schedule_radius CHECK (geofence_radius_m BETWEEN 25 AND 5000),
    CONSTRAINT chk_schedule_status CHECK (status IN ('scheduled', 'cancelled', 'completed')),
    CONSTRAINT chk_schedule_geofence_pair CHECK (
        (geofence_lat IS NULL AND geofence_lng IS NULL)
        OR (geofence_lat BETWEEN -90 AND 90 AND geofence_lng BETWEEN -180 AND 180)
    )
);

CREATE INDEX IF NOT EXISTS idx_committee_schedules_comm_start
    ON public.committee_schedules (committee_id, starts_at DESC);

CREATE INDEX IF NOT EXISTS idx_committee_schedules_dept
    ON public.committee_schedules (department_id);

CREATE TABLE IF NOT EXISTS public.committee_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    schedule_id UUID NOT NULL REFERENCES public.committee_schedules(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'present',
    method VARCHAR(20) NOT NULL DEFAULT 'geofence',
    checked_in_lat DOUBLE PRECISION,
    checked_in_lng DOUBLE PRECISION,
    distance_m INTEGER,
    accuracy_m INTEGER,
    marked_by_id UUID,
    checked_in_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_attendance_schedule_student UNIQUE (schedule_id, student_id),
    CONSTRAINT chk_attendance_status CHECK (status IN ('present', 'late', 'excused', 'absent')),
    CONSTRAINT chk_attendance_method CHECK (method IN ('geofence', 'manual', 'self'))
);

CREATE INDEX IF NOT EXISTS idx_committee_attendance_schedule
    ON public.committee_attendance (schedule_id);

-- Milestone 17 Polish: Task/Meeting type + 4-Digit Room PIN fallback
ALTER TABLE public.committee_schedules
    ADD COLUMN IF NOT EXISTS session_type VARCHAR(20) NOT NULL DEFAULT 'meeting',
    ADD COLUMN IF NOT EXISTS room_pin VARCHAR(4);

ALTER TABLE public.committee_schedules
    DROP CONSTRAINT IF EXISTS chk_schedule_type;
ALTER TABLE public.committee_schedules
    ADD CONSTRAINT chk_schedule_type CHECK (session_type IN ('meeting', 'task'));

ALTER TABLE public.committee_schedules
    DROP CONSTRAINT IF EXISTS chk_schedule_room_pin;
ALTER TABLE public.committee_schedules
    ADD CONSTRAINT chk_schedule_room_pin CHECK (room_pin IS NULL OR room_pin ~ '^[0-9]{4}$');

ALTER TABLE public.committee_attendance
    DROP CONSTRAINT IF EXISTS chk_attendance_method;
ALTER TABLE public.committee_attendance
    ADD CONSTRAINT chk_attendance_method CHECK (method IN ('geofence', 'pin', 'manual', 'self'));

-- ============================================================================
-- MILESTONE 18: Canonical Colleges & PR College Blacklisting
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.colleges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(160) NOT NULL,
    short_code VARCHAR(32),
    city VARCHAR(80) NOT NULL DEFAULT 'Mumbai',
    normalized_name VARCHAR(160) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_colleges_normalized_name UNIQUE (normalized_name)
);

CREATE INDEX IF NOT EXISTS idx_colleges_active_name
    ON public.colleges (is_active, name);

ALTER TABLE public.students
    ADD COLUMN IF NOT EXISTS college_id UUID REFERENCES public.colleges(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS college_locked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_students_college_id
    ON public.students (college_id);

CREATE TABLE IF NOT EXISTS public.committee_college_blacklist (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    committee_id UUID NOT NULL REFERENCES public.committees(id) ON DELETE CASCADE,
    college_id UUID NOT NULL REFERENCES public.colleges(id) ON DELETE CASCADE,
    reason TEXT,
    blocked_by_kind VARCHAR(20) NOT NULL,
    blocked_by_id UUID NOT NULL,
    blocked_by_name VARCHAR(120) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_committee_college_blacklist UNIQUE (committee_id, college_id)
);

CREATE INDEX IF NOT EXISTS idx_ccb_committee
    ON public.committee_college_blacklist (committee_id);

CREATE INDEX IF NOT EXISTS idx_ccb_college
    ON public.committee_college_blacklist (college_id);

-- Starter canonical Mumbai college directory (PR/Core can add more from Committee OS)
INSERT INTO public.colleges (name, short_code, city, normalized_name)
VALUES
    ('Kishinchand Chellaram (KC) College', 'KC', 'Mumbai', 'kishinchand chellaram kc college'),
    ('H.R. College of Commerce and Economics', 'HR', 'Mumbai', 'h r college of commerce and economics'),
    ('Jai Hind College', 'JHC', 'Mumbai', 'jai hind college'),
    ('St. Xavier''s College, Mumbai', 'SXC', 'Mumbai', 'st xavier s college mumbai'),
    ('Sophia College for Women', 'SOPHIA', 'Mumbai', 'sophia college for women'),
    ('Mithibai College', 'MITHIBAI', 'Mumbai', 'mithibai college'),
    ('Narsee Monjee College of Commerce & Economics', 'NM', 'Mumbai', 'narsee monjee college of commerce economics'),
    ('NMIMS University', 'NMIMS', 'Mumbai', 'nmims university'),
    ('R.D. & S.H. National College', 'NATIONAL', 'Mumbai', 'r d s h national college'),
    ('Sydenham College of Commerce and Economics', 'SYDENHAM', 'Mumbai', 'sydenham college of commerce and economics'),
    ('Ramnarain Ruia Autonomous College', 'RUIA', 'Mumbai', 'ramnarain ruia autonomous college'),
    ('D.G. Ruparel College', 'RUPAREL', 'Mumbai', 'd g ruparel college'),
    ('Wilson College', 'WILSON', 'Mumbai', 'wilson college'),
    ('K.J. Somaiya College', 'SOMAIYA', 'Mumbai', 'k j somaiya college'),
    ('Thakur College of Science & Commerce', 'TCSC', 'Mumbai', 'thakur college of science commerce'),
    ('Nagindas Khandwala College', 'NKC', 'Mumbai', 'nagindas khandwala college'),
    ('R.A. Podar College of Commerce & Economics', 'PODAR', 'Mumbai', 'r a podar college of commerce economics'),
    ('Lala Lajpatrai College', 'LALA', 'Mumbai', 'lala lajpatrai college'),
    ('St. Andrew''s College', 'ANDREWS', 'Mumbai', 'st andrew s college'),
    ('Usha Pravin Gandhi College', 'UPG', 'Mumbai', 'usha pravin gandhi college'),
    ('Veermata Jijabai Technological Institute', 'VJTI', 'Mumbai', 'veermata jijabai technological institute'),
    ('Dwarkadas J. Sanghvi College of Engineering', 'DJSCE', 'Mumbai', 'dwarkadas j sanghvi college of engineering')
ON CONFLICT (normalized_name) DO NOTHING;            

-- ============================================================================
-- MILESTONE 19: Student Ticket Cancellation & Automated FIFO Waitlist
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ticket_waitlist (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    tier_id UUID NOT NULL REFERENCES public.ticket_tiers(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    team_name VARCHAR(100),
    status VARCHAR(20) NOT NULL DEFAULT 'waiting',
    promoted_ticket_id UUID REFERENCES public.tickets(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    promoted_at TIMESTAMPTZ,
    CONSTRAINT chk_waitlist_status CHECK (status IN ('waiting', 'promoted', 'cancelled', 'expired'))
);

-- One active waitlist slot per student per tier (leaving sets status='cancelled', allowing re-join)
CREATE UNIQUE INDEX IF NOT EXISTS uq_ticket_waitlist_active
    ON public.ticket_waitlist (tier_id, student_id)
    WHERE status = 'waiting';

-- Strict FIFO lookup index for atomic promotion on seat release
CREATE INDEX IF NOT EXISTS idx_ticket_waitlist_fifo
    ON public.ticket_waitlist (tier_id, created_at ASC, id ASC)
    WHERE status = 'waiting';

CREATE INDEX IF NOT EXISTS idx_ticket_waitlist_student
    ON public.ticket_waitlist (student_id, status);

-- ============================================================================
-- MILESTONE 20: Event Discovery Search, Category Tags & Page Views Analytics
-- ============================================================================

DO $$
DECLARE
    col_type TEXT;
    col_udt  TEXT;
BEGIN
    SELECT data_type, udt_name
    INTO col_type, col_udt
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'events'
      AND column_name = 'category_tags';

    IF col_type IS NULL THEN
        ALTER TABLE public.events
            ADD COLUMN category_tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
    ELSIF col_type <> 'ARRAY' THEN
        ALTER TABLE public.events
            ALTER COLUMN category_tags DROP DEFAULT;

        ALTER TABLE public.events
            ALTER COLUMN category_tags TYPE TEXT[]
            USING (
                CASE
                    WHEN category_tags IS NULL OR btrim(category_tags::text, ' ,') = ''
                        THEN ARRAY[]::TEXT[]
                    ELSE array_remove(
                        regexp_split_to_array(btrim(category_tags::text, ' ,'), '\s*,\s*'),
                        ''
                    )
                END
            );

        UPDATE public.events
            SET category_tags = ARRAY[]::TEXT[]
            WHERE category_tags IS NULL;

        ALTER TABLE public.events
            ALTER COLUMN category_tags SET DEFAULT ARRAY[]::TEXT[],
            ALTER COLUMN category_tags SET NOT NULL;
    ELSIF col_udt <> '_text' THEN
        ALTER TABLE public.events
            ALTER COLUMN category_tags DROP DEFAULT;

        ALTER TABLE public.events
            ALTER COLUMN category_tags TYPE TEXT[]
            USING COALESCE(category_tags::TEXT[], ARRAY[]::TEXT[]);

        ALTER TABLE public.events
            ALTER COLUMN category_tags SET DEFAULT ARRAY[]::TEXT[],
            ALTER COLUMN category_tags SET NOT NULL;
    END IF;
END $$;

ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS page_views INTEGER NOT NULL DEFAULT 0;

UPDATE public.events
    SET page_views = 0
    WHERE page_views IS NULL;

ALTER TABLE public.events
    ALTER COLUMN page_views SET DEFAULT 0,
    ALTER COLUMN page_views SET NOT NULL;

ALTER TABLE public.events
    DROP CONSTRAINT IF EXISTS chk_events_page_views_nonneg;
ALTER TABLE public.events
    ADD CONSTRAINT chk_events_page_views_nonneg CHECK (page_views >= 0);

CREATE INDEX IF NOT EXISTS idx_events_category_tags_gin
    ON public.events USING GIN (category_tags);

CREATE INDEX IF NOT EXISTS idx_events_page_views_desc
    ON public.events (page_views DESC);    