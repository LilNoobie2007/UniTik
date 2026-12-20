-- ============================================================================
-- Milestone 22: Booking Device Fingerprinting & Fraud Risk Scoring
-- Preserves existing booking_device VARCHAR(100) and fraud_risk_score NUMERIC(5,2)
-- ============================================================================

ALTER TABLE public.tickets
    ADD COLUMN IF NOT EXISTS booking_device VARCHAR(100),
    ADD COLUMN IF NOT EXISTS device_fingerprint VARCHAR(64),
    ADD COLUMN IF NOT EXISTS booking_ip VARCHAR(64),
    ADD COLUMN IF NOT EXISTS fraud_risk_score NUMERIC(5, 2) DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS fraud_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS risk_reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS risk_reviewed_by UUID REFERENCES public.organizers(id) ON DELETE SET NULL;

UPDATE public.tickets
    SET fraud_risk_score = 0.00
    WHERE fraud_risk_score IS NULL;

ALTER TABLE public.tickets
    ALTER COLUMN fraud_risk_score SET DEFAULT 0.00,
    ALTER COLUMN fraud_risk_score SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tickets_fraud_risk_score_range'
    ) THEN
        ALTER TABLE public.tickets
            ADD CONSTRAINT tickets_fraud_risk_score_range
            CHECK (fraud_risk_score >= 0.00 AND fraud_risk_score <= 1.00);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tickets_device_fp_issued
    ON public.tickets (device_fingerprint, issued_at DESC)
    WHERE device_fingerprint IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tickets_booking_ip_issued
    ON public.tickets (booking_ip, issued_at DESC)
    WHERE booking_ip IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tickets_high_risk
    ON public.tickets (fraud_risk_score DESC, issued_at DESC)
    WHERE fraud_risk_score >= 0.35;

CREATE INDEX IF NOT EXISTS idx_tickets_student_issued
    ON public.tickets (student_id, issued_at DESC);