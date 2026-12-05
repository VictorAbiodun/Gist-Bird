-- Migration 0009: Open signup (Student / Graduate / General), School Verification Badges, and Direct Chats (Instagram-style DM)

-- 1. Drop the school-email-only signup trigger so anyone can join Gist Bird
DROP TRIGGER IF EXISTS enforce_school_email ON auth.users;
DROP FUNCTION IF EXISTS public.enforce_school_email();

-- 2. Allow direct chats without an originating paper (Instagram-style username DMs)
ALTER TABLE public.chats
  ALTER COLUMN paper_id DROP NOT NULL;

-- 3. Add account_type, avatar (if missing), and school verification fields to public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar text,
  ADD COLUMN IF NOT EXISTS account_type text NOT NULL DEFAULT 'student'
    CHECK (account_type IN ('student', 'graduate', 'general')),
  ADD COLUMN IF NOT EXISTS school_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_school_email text;

-- Backfill user_tag for existing profiles that do not have one yet so everyone is discoverable by @username
UPDATE public.profiles
SET user_tag = COALESCE(
  NULLIF(regexp_replace(lower(display_name), '[^a-z0-9_]', '', 'g'), ''),
  'bird_' || left(id::text, 6)
)
WHERE user_tag IS NULL OR trim(user_tag) = '';

-- Existing users signed up under the school-email-only era — mark verified if their email is a school domain
UPDATE public.profiles p
SET
  school_verified = true,
  verified_school_email = COALESCE(p.verified_school_email, u.email)
FROM auth.users u
WHERE p.id = u.id
  AND (
    lower(split_part(u.email, '@', 2)) LIKE '%.edu.ng'
    OR lower(split_part(u.email, '@', 2)) LIKE '%.edu'
    OR lower(split_part(u.email, '@', 2)) LIKE '%.edu.%'
    OR lower(split_part(u.email, '@', 2)) LIKE '%.ac.%'
    OR EXISTS (SELECT 1 FROM public.allowed_domains d WHERE d.domain = lower(split_part(u.email, '@', 2)))
  );

-- 4. Fast case-insensitive search indexes for @username and display_name discovery
CREATE INDEX IF NOT EXISTS profiles_user_tag_lower_idx
  ON public.profiles (lower(user_tag));

CREATE INDEX IF NOT EXISTS profiles_display_name_lower_idx
  ON public.profiles (lower(display_name));

-- 5. Update get_chat and get_chats to include avatar, user_tag, account_type, and school_verified
CREATE OR REPLACE FUNCTION public.get_chats() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(x ORDER BY x->>'last_at' DESC) FROM (
      SELECT jsonb_build_object(
        'id', c.id,
        'other_id', o.id,
        'other_name', o.display_name,
        'other_scarf', o.scarf,
        'other_avatar', COALESCE(o.photo_url, o.avatar),
        'other_user_tag', o.user_tag,
        'other_account_type', o.account_type,
        'other_school_verified', o.school_verified,
        'paper_id', c.paper_id,
        'last', (SELECT body FROM messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1),
        'last_at', COALESCE((SELECT created_at FROM messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1), c.created_at)
      ) AS x
      FROM chats c
      JOIN profiles o ON o.id = CASE WHEN c.user_a = auth.uid() THEN c.user_b ELSE c.user_a END
      WHERE auth.uid() IN (c.user_a, c.user_b)
        AND NOT is_blocked_between(auth.uid(), o.id)
    ) t
  ), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.get_chat(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c chats; o profiles; p papers;
BEGIN
  SELECT * INTO c FROM chats WHERE id = p_id AND auth.uid() IN (user_a, user_b);
  IF c.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM profiles WHERE id = CASE WHEN c.user_a = auth.uid() THEN c.user_b ELSE c.user_a END;
  IF c.paper_id IS NOT NULL THEN
    SELECT * INTO p FROM papers WHERE id = c.paper_id;
  END IF;
  RETURN jsonb_build_object(
    'id', c.id,
    'other_id', o.id,
    'other_name', o.display_name,
    'other_scarf', o.scarf,
    'other_avatar', COALESCE(o.photo_url, o.avatar),
    'other_user_tag', o.user_tag,
    'other_account_type', o.account_type,
    'other_school_verified', o.school_verified,
    'other_interests', to_jsonb(o.interests),
    'other_starter', o.starter_prompt,
    'paper_body', CASE WHEN c.paper_id IS NOT NULL THEN p.body ELSE NULL END,
    'blocked', is_blocked_between(auth.uid(), o.id),
    'me', auth.uid()
  );
END $$;

-- 6. Make accept_paper reuse an existing unified chat (e.g. an earlier DM) instead of colliding on chats_unique_pair_idx
CREATE OR REPLACE FUNCTION public.accept_paper(p_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p papers;
  cid uuid;
  me profiles;
BEGIN
  me := require_active();
  SELECT * INTO p FROM papers WHERE id = p_id AND recipient_id = me.id AND state IN ('landed', 'opened') FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  IF is_blocked_between(p.author_id, me.id) THEN RAISE EXCEPTION 'not_found'; END IF;

  UPDATE papers SET state = 'accepted' WHERE id = p.id;

  SELECT id INTO cid
  FROM chats
  WHERE (user_a = p.author_id AND user_b = me.id)
     OR (user_a = me.id AND user_b = p.author_id)
  LIMIT 1;

  IF cid IS NOT NULL THEN
    UPDATE chats SET paper_id = COALESCE(paper_id, p.id) WHERE id = cid;
    INSERT INTO messages (chat_id, sender_id, body)
      VALUES (cid, p.author_id, '💌 ' || p.body);
  ELSE
    INSERT INTO chats (paper_id, user_a, user_b)
      VALUES (p.id, p.author_id, me.id)
      RETURNING id INTO cid;
  END IF;

  INSERT INTO notifications (user_id, kind, title, body, data)
    VALUES (
      p.author_id,
      'paper_accepted',
      me.display_name || ' said hi!',
      'Your paper got a reply.',
      jsonb_build_object('chat_id', cid, 'paper_id', p.id)
    );

  RETURN cid;
END $$;
