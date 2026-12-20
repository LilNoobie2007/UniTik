-- ============================================================================
-- Milestone 18: Canonical Colleges & PR College Blacklisting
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