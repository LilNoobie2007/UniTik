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