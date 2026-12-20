-- ============================================================================
-- Milestone 17: Department Schedules & Geofenced Attendance (+ Room PIN)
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