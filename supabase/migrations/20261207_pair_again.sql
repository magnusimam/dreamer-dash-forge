-- =====================================================================
-- Pair Again (mutual pick) + weekly shuffle fix
-- =====================================================================
-- Rule: any user can pick ONE past Dream Pair partner. When both have
-- picked each other they are paired together (50 DR each, charged only
-- when the pair is actually created):
--   * at the next weekly shuffle (mutual picks are paired first), or
--   * immediately, if neither of them has a pair this week, or
--   * immediately on Monday (grace window), breaking their fresh random
--     pairs as long as no partner check-in happened on them yet. The two
--     left-behind partners get paired with each other (or queued).
-- The extension feature is untouched and still works as before.
--
-- Shuffle fix: _auto_pair_dreamers used to bail out with "Already paired
-- this week" whenever ANY pair existed for the week, so a single
-- extension blocked pairing for everyone. It now records its run in
-- pair_shuffle_runs and only shuffles users who don't have a pair yet.
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.pair_again_picks (
  picker_id  UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  picked_id  UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (picker_id <> picked_id)
);
CREATE INDEX IF NOT EXISTS idx_pair_again_picked ON public.pair_again_picks(picked_id);
ALTER TABLE public.pair_again_picks ENABLE ROW LEVEL SECURITY;
-- No policies: only SECURITY DEFINER RPCs touch this table.
REVOKE ALL ON public.pair_again_picks FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.pair_shuffle_runs (
  week_start DATE PRIMARY KEY,
  ran_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  pairs_created INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE public.pair_shuffle_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pair_shuffle_runs FROM anon, authenticated;

-- ---------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._pair_week_start(p_day DATE DEFAULT CURRENT_DATE)
RETURNS DATE LANGUAGE sql IMMUTABLE AS $$
  SELECT (p_day - ((EXTRACT(DOW FROM p_day)::INT + 6) % 7))::DATE;
$$;

CREATE OR REPLACE FUNCTION public._current_pair_of(p_user UUID, p_week DATE)
RETURNS public.dream_pairs LANGUAGE sql STABLE AS $$
  SELECT * FROM public.dream_pairs
  WHERE week_start = p_week AND status = 'active'
    AND (user1_id = p_user OR user2_id = p_user)
  LIMIT 1;
$$;

-- Creates the Pair Again pair for p_week, charging both 50 DR.
-- Caller must hold the pairing lock and have checked eligibility.
CREATE OR REPLACE FUNCTION public._create_pair_again(p_a UUID, p_b UUID, p_week DATE)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_cost CONSTANT INTEGER := 50;
  v_low INTEGER;
BEGIN
  PERFORM 1 FROM public.users WHERE id IN (p_a, p_b) FOR UPDATE;
  SELECT COUNT(*) INTO v_low FROM public.users
  WHERE id IN (p_a, p_b) AND balance < v_cost;
  IF v_low > 0 THEN RETURN FALSE; END IF;

  UPDATE public.users SET balance = balance - v_cost WHERE id IN (p_a, p_b);
  INSERT INTO public.transactions (user_id, type, amount, description) VALUES
    (p_a, 'bonus', -v_cost, 'Dream Pair "Pair Again" fee'),
    (p_b, 'bonus', -v_cost, 'Dream Pair "Pair Again" fee');
  PERFORM public.record_recycling(v_cost * 2);

  INSERT INTO public.dream_pairs (user1_id, user2_id, week_start, week_end)
  VALUES (p_a, p_b, p_week, p_week + 6);

  DELETE FROM public.pair_again_picks WHERE picker_id IN (p_a, p_b);
  DELETE FROM public.pair_queue WHERE user_id IN (p_a, p_b);
  RETURN TRUE;
END; $$;
REVOKE ALL ON FUNCTION public._create_pair_again(UUID, UUID, DATE) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Weekly shuffle (replaces the old body; admin wrapper unchanged)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._auto_pair_dreamers()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_week DATE := public._pair_week_start(CURRENT_DATE);
  v_pick RECORD;
  v_users UUID[];
  v_count INTEGER;
  v_i INTEGER := 1;
  v_random INTEGER := 0;
  v_again INTEGER := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('dream_pairing'));

  IF EXISTS (SELECT 1 FROM public.pair_shuffle_runs WHERE week_start = v_week) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already paired this week');
  END IF;

  UPDATE public.dream_pairs SET status = 'ended'
  WHERE status = 'active' AND week_end < v_week;

  -- 1) mutual Pair Again picks first
  FOR v_pick IN
    SELECT a.picker_id AS a_id, a.picked_id AS b_id
    FROM public.pair_again_picks a
    JOIN public.pair_again_picks b ON b.picker_id = a.picked_id AND b.picked_id = a.picker_id
    WHERE a.picker_id < a.picked_id
  LOOP
    IF (public._current_pair_of(v_pick.a_id, v_week)).id IS NULL
       AND (public._current_pair_of(v_pick.b_id, v_week)).id IS NULL THEN
      IF public._create_pair_again(v_pick.a_id, v_pick.b_id, v_week) THEN
        v_again := v_again + 1;
      END IF;
    END IF;
  END LOOP;

  -- 2) random shuffle of everyone still without a pair this week
  SELECT ARRAY_AGG(u.id ORDER BY random()) INTO v_users
  FROM public.users u
  WHERE NOT EXISTS (
    SELECT 1 FROM public.dream_pairs p
    WHERE p.week_start = v_week AND p.status = 'active'
      AND u.id IN (p.user1_id, p.user2_id)
  );

  v_count := COALESCE(array_length(v_users, 1), 0);
  WHILE v_i < v_count LOOP
    INSERT INTO public.dream_pairs (user1_id, user2_id, week_start, week_end)
    VALUES (v_users[v_i], v_users[v_i + 1], v_week, v_week + 6);
    v_random := v_random + 1;
    v_i := v_i + 2;
  END LOOP;

  -- everyone paired this week leaves the queue; odd one out joins it
  DELETE FROM public.pair_queue q WHERE EXISTS (
    SELECT 1 FROM public.dream_pairs p
    WHERE p.week_start = v_week AND p.status = 'active'
      AND q.user_id IN (p.user1_id, p.user2_id));
  IF v_count % 2 = 1 THEN
    INSERT INTO public.pair_queue (user_id) VALUES (v_users[v_count])
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  INSERT INTO public.pair_shuffle_runs (week_start, pairs_created)
  VALUES (v_week, v_random + v_again);

  RETURN jsonb_build_object('success', true, 'pairs_created', v_random + v_again,
                            'pair_again_pairs', v_again);
END; $$;
REVOKE ALL ON FUNCTION public._auto_pair_dreamers() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Try to make a mutual pick into a pair right now.
-- Returns 'paired_now' | 'next_week' | 'low_balance'
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._try_pair_again_now(p_a UUID, p_b UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_week DATE := public._pair_week_start(CURRENT_DATE);
  v_pa public.dream_pairs;
  v_pb public.dream_pairs;
  v_xa UUID;  -- a's current random partner
  v_xb UUID;  -- b's current random partner
  v_wait UUID;
BEGIN
  v_pa := public._current_pair_of(p_a, v_week);
  v_pb := public._current_pair_of(p_b, v_week);

  -- already together this week (e.g. extension) — nothing to do now
  IF v_pa.id IS NOT NULL AND v_pa.id = v_pb.id THEN
    RETURN 'next_week';
  END IF;

  IF v_pa.id IS NOT NULL OR v_pb.id IS NOT NULL THEN
    -- Grace window: Monday only, and only pairs made this week
    -- (not extensions) with no partner check-in yet can be broken.
    IF CURRENT_DATE <> v_week THEN RETURN 'next_week'; END IF;
    IF v_pa.id IS NOT NULL AND (v_pa.created_at < v_week
        OR v_pa.user1_checked_for_2 OR v_pa.user2_checked_for_1) THEN
      RETURN 'next_week';
    END IF;
    IF v_pb.id IS NOT NULL AND (v_pb.created_at < v_week
        OR v_pb.user1_checked_for_2 OR v_pb.user2_checked_for_1) THEN
      RETURN 'next_week';
    END IF;
    IF EXISTS (SELECT 1 FROM public.users WHERE id IN (p_a, p_b) AND balance < 50) THEN
      RETURN 'low_balance';
    END IF;

    IF v_pa.id IS NOT NULL THEN
      v_xa := CASE WHEN v_pa.user1_id = p_a THEN v_pa.user2_id ELSE v_pa.user1_id END;
      DELETE FROM public.dream_pairs WHERE id = v_pa.id;
    END IF;
    IF v_pb.id IS NOT NULL THEN
      v_xb := CASE WHEN v_pb.user1_id = p_b THEN v_pb.user2_id ELSE v_pb.user1_id END;
      DELETE FROM public.dream_pairs WHERE id = v_pb.id;
    END IF;
  END IF;

  IF NOT public._create_pair_again(p_a, p_b, v_week) THEN
    RETURN 'low_balance';
  END IF;

  -- re-home the partners left behind
  IF v_xa IS NOT NULL AND v_xb IS NOT NULL THEN
    INSERT INTO public.dream_pairs (user1_id, user2_id, week_start, week_end)
    VALUES (v_xa, v_xb, v_week, v_week + 6);
  ELSE
    v_xa := COALESCE(v_xa, v_xb);
    IF v_xa IS NOT NULL THEN
      SELECT user_id INTO v_wait FROM public.pair_queue
      WHERE user_id <> v_xa ORDER BY joined_at LIMIT 1;
      IF v_wait IS NOT NULL THEN
        INSERT INTO public.dream_pairs (user1_id, user2_id, week_start, week_end)
        VALUES (v_xa, v_wait, v_week, v_week + 6);
        DELETE FROM public.pair_queue WHERE user_id = v_wait;
      ELSE
        INSERT INTO public.pair_queue (user_id) VALUES (v_xa) ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;

  RETURN 'paired_now';
END; $$;
REVOKE ALL ON FUNCTION public._try_pair_again_now(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Public RPCs
-- ---------------------------------------------------------------------

-- Past partners + pick state for the Pair Again list
CREATE OR REPLACE FUNCTION public.get_pair_again_options(p_init_data TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_me public.users := public.app_user(p_init_data);
  v_week DATE := public._pair_week_start(CURRENT_DATE);
  v_my_pick UUID;
BEGIN
  SELECT picked_id INTO v_my_pick FROM public.pair_again_picks WHERE picker_id = v_me.id;

  RETURN jsonb_build_object(
    'success', true,
    'my_pick', v_my_pick,
    'is_grace_day', CURRENT_DATE = v_week,
    'partners', COALESCE((
      SELECT jsonb_agg(row_to_json(t) ORDER BY t.last_week DESC)
      FROM (
        SELECT u.id, u.first_name, u.last_name, u.username, u.photo_url, u.telegram_id,
               MAX(p.week_start) AS last_week,
               COUNT(*) AS weeks_together,
               EXISTS (SELECT 1 FROM public.pair_again_picks k
                       WHERE k.picker_id = u.id AND k.picked_id = v_me.id) AS picked_me
        FROM public.dream_pairs p
        JOIN public.users u
          ON u.id = CASE WHEN p.user1_id = v_me.id THEN p.user2_id ELSE p.user1_id END
        WHERE (p.user1_id = v_me.id OR p.user2_id = v_me.id)
          AND p.week_start < v_week
        GROUP BY u.id
      ) t
    ), '[]'::jsonb)
  );
END; $$;
GRANT EXECUTE ON FUNCTION public.get_pair_again_options(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_pair_again_pick(p_init_data TEXT, p_partner_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_me public.users := public.app_user(p_init_data);
  v_week DATE := public._pair_week_start(CURRENT_DATE);
  v_partner public.users;
  v_mutual BOOLEAN;
  v_result TEXT;
BEGIN
  IF p_partner_id IS NULL OR p_partner_id = v_me.id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid partner');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.dream_pairs
    WHERE week_start < v_week
      AND ((user1_id = v_me.id AND user2_id = p_partner_id)
        OR (user2_id = v_me.id AND user1_id = p_partner_id))
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You can only pick someone you were paired with before');
  END IF;

  IF v_me.balance < 50 THEN
    RETURN jsonb_build_object('success', false, 'error', 'You need at least 50 DR to Pair Again');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('dream_pairing'));

  INSERT INTO public.pair_again_picks (picker_id, picked_id)
  VALUES (v_me.id, p_partner_id)
  ON CONFLICT (picker_id) DO UPDATE SET picked_id = EXCLUDED.picked_id, created_at = NOW();

  SELECT * INTO v_partner FROM public.users WHERE id = p_partner_id;
  SELECT EXISTS (SELECT 1 FROM public.pair_again_picks
                 WHERE picker_id = p_partner_id AND picked_id = v_me.id) INTO v_mutual;

  IF NOT v_mutual THEN
    RETURN jsonb_build_object('success', true, 'status', 'waiting',
      'partner_name', v_partner.first_name, 'partner_telegram_id', v_partner.telegram_id);
  END IF;

  v_result := public._try_pair_again_now(v_me.id, p_partner_id);
  RETURN jsonb_build_object('success', true, 'status', v_result,
    'partner_name', v_partner.first_name, 'partner_telegram_id', v_partner.telegram_id);
END; $$;
GRANT EXECUTE ON FUNCTION public.set_pair_again_pick(TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.clear_pair_again_pick(p_init_data TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_me public.users := public.app_user(p_init_data);
BEGIN
  DELETE FROM public.pair_again_picks WHERE picker_id = v_me.id;
  RETURN jsonb_build_object('success', true);
END; $$;
GRANT EXECUTE ON FUNCTION public.clear_pair_again_pick(TEXT) TO anon, authenticated;

-- The shuffle for the week of 2026-12-07 was blocked by the old bug and
-- the owner chose not to re-run it this week. Mark it as done so the
-- fixed shuffle starts with next week's run. Delete this row to run it now.
INSERT INTO public.pair_shuffle_runs (week_start, pairs_created)
VALUES ('2026-12-07', 0) ON CONFLICT DO NOTHING;

COMMIT;
