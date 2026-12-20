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