-- Migration 0011: Instant Paper Delivery, Voice Note SQL Exemption, and 10 MB Bucket Limit

-- 1. Set flight duration config to 0 and immediately land any currently flying papers
UPDATE public.app_config
SET value = '0'
WHERE key IN ('flight_min_seconds', 'flight_max_seconds', 'flight_seconds_per_100_units');

UPDATE public.papers
SET state = 'landed', lands_at = now()
WHERE state = 'flying';

-- 2. Deliver new papers immediately to recipient's tree
CREATE OR REPLACE FUNCTION public.send_paper(p_body text, p_origin text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me profiles;
  body text := trim(p_body);
  rid uuid;
  pid uuid;
BEGIN
  me := require_active();
  IF char_length(body) < cfg_int('min_paper_chars') THEN RAISE EXCEPTION 'too_short'; END IF;
  IF char_length(body) > cfg_int('max_paper_chars') THEN RAISE EXCEPTION 'too_long'; END IF;
  IF contains_contact_info(body) THEN RAISE EXCEPTION 'contact_info'; END IF;
  IF NOT EXISTS (SELECT 1 FROM campus_spots WHERE id = p_origin AND kind IN ('shared','academic','gate')) THEN
    RAISE EXCEPTION 'invalid_spot';
  END IF;
  IF me.papers_day <> lagos_today() THEN
    UPDATE profiles SET papers_day = lagos_today(), papers_used = 0 WHERE id = me.id RETURNING * INTO me;
  END IF;
  IF me.papers_used >= cfg_int('daily_papers') THEN RAISE EXCEPTION 'no_papers_left'; END IF;
  UPDATE profiles SET papers_used = papers_used + 1 WHERE id = me.id;

  rid := pick_recipient(me.id, '{}');
  IF rid IS NULL THEN
    INSERT INTO papers (author_id, body, origin_spot, state)
    VALUES (me.id, body, p_origin, 'returned')
    RETURNING id INTO pid;
    INSERT INTO notifications (user_id, kind, title, body, data)
    VALUES (
      me.id,
      'paper_returned',
      'Nobody picked it up yet',
      'Campus is quiet right now. Try again a little later.',
      jsonb_build_object('paper_id', pid)
    );
    RETURN pid;
  END IF;

  INSERT INTO papers (author_id, body, origin_spot, recipient_id, state, lands_at, expires_at)
  VALUES (
    me.id,
    body,
    p_origin,
    rid,
    'landed',
    now(),
    now() + make_interval(hours => cfg_int('hold_hours'))
  )
  RETURNING id INTO pid;

  INSERT INTO notifications (user_id, kind, title, body, data)
  VALUES (
    rid,
    'paper_landed',
    'A paper landed for you',
    'Come see what Chief Coo brought.',
    jsonb_build_object('paper_id', pid)
  );

  INSERT INTO notifications (user_id, kind, title, body, data)
  VALUES (
    me.id,
    'paper_delivered',
    'Your paper don land',
    'Chief Coo delivered it straight away.',
    jsonb_build_object('paper_id', pid)
  );

  RETURN pid;
END $$;

-- 3. Passed papers also land immediately on the next recipient
CREATE OR REPLACE FUNCTION public.advance_paper(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p papers;
  next_id uuid;
BEGIN
  SELECT * INTO p FROM papers WHERE id = p_id FOR UPDATE;
  IF p.id IS NULL OR p.state NOT IN ('flying','landed','opened') THEN RETURN; END IF;
  IF p.recipient_id IS NOT NULL THEN p.passed_by := p.passed_by || p.recipient_id; END IF;
  p.hops := p.hops + 1;
  next_id := CASE WHEN p.hops >= cfg_int('max_hops') THEN NULL ELSE pick_recipient(p.author_id, p.passed_by) END;

  IF next_id IS NULL THEN
    UPDATE papers
    SET state = 'returned',
        passed_by = p.passed_by,
        hops = p.hops,
        recipient_id = NULL,
        expires_at = NULL
    WHERE id = p.id;
    INSERT INTO notifications (user_id, kind, title, body, data)
    VALUES (
      p.author_id,
      'paper_returned',
      'Nobody picked it up yet',
      'Chief Coo dey come back. Send it again, or tweak the words first.',
      jsonb_build_object('paper_id', p.id)
    );
  ELSE
    UPDATE papers
    SET recipient_id = next_id,
        state = 'landed',
        passed_by = p.passed_by,
        hops = p.hops,
        sent_at = now(),
        lands_at = now(),
        expires_at = now() + make_interval(hours => cfg_int('hold_hours'))
    WHERE id = p.id;

    INSERT INTO notifications (user_id, kind, title, body, data)
    VALUES (
      next_id,
      'paper_landed',
      'A paper landed for you',
      'Come see what Chief Coo brought.',
      jsonb_build_object('paper_id', p.id)
    );
  END IF;
END $$;

-- 4. Skip contact-info false-positives on voice-note payloads & encrypted payloads
CREATE OR REPLACE FUNCTION public.send_message(p_chat uuid, p_body text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c chats;
  me profiles;
  body text := trim(p_body);
  mid bigint;
  other uuid;
  total int;
  is_special boolean;
BEGIN
  me := require_active();
  SELECT * INTO c FROM chats WHERE id = p_chat AND me.id IN (user_a, user_b);
  IF c.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  other := CASE WHEN c.user_a = me.id THEN c.user_b ELSE c.user_a END;
  IF is_blocked_between(me.id, other) THEN RAISE EXCEPTION 'not_found'; END IF;
  IF char_length(body) = 0 THEN RAISE EXCEPTION 'too_short'; END IF;

  is_special := body LIKE 'e2ee:v1:%' OR body LIKE '__gb_voice_v1__:%';
  SELECT count(*) INTO total FROM messages WHERE chat_id = c.id;
  IF NOT is_special AND contains_contact_info(body) AND total < cfg_int('contact_unlock_messages') THEN
    RAISE EXCEPTION 'contact_info';
  END IF;

  INSERT INTO messages (chat_id, sender_id, body) VALUES (c.id, me.id, body) RETURNING id INTO mid;

  IF NOT EXISTS (
    SELECT 1 FROM notifications
    WHERE user_id = other
      AND kind = 'new_message'
      AND read_at IS NULL
      AND (data->>'chat_id') = c.id::text
      AND created_at > now() - interval '5 minutes'
  ) THEN
    INSERT INTO notifications (user_id, kind, title, body, data)
    VALUES (
      other,
      'new_message',
      me.display_name || ' sent you a message',
      CASE
        WHEN body LIKE '__gb_voice_v1__:%' THEN '🎤 Voice note'
        ELSE NULL
      END,
      jsonb_build_object('chat_id', c.id)
    );
  END IF;
  RETURN mid;
END $$;

-- 5. Raise voice-notes private bucket file size limit to 10 MB (supports up to 5 min audio)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('voice-notes', 'voice-notes', false, 10485760)
ON CONFLICT (id) DO UPDATE SET file_size_limit = 10485760, public = false;
