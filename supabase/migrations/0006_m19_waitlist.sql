-- ============================================================================
-- Milestone 19: Student Ticket Cancellation & Automated FIFO Waitlist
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