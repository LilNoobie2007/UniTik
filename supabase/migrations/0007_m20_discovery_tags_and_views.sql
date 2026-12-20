-- ============================================================================
-- Milestone 20: Event Discovery Search, Category Tags & Page Views Analytics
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