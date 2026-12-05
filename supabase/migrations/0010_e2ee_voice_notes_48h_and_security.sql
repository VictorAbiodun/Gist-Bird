-- Migration 0010: Real E2EE Public Keys, 48h Auto-Clearing Chats, Private Voice Notes Bucket, and Security RLS Fixes

-- 1. Fix permissive RLS policies on feed_likes and feed_reposts
DROP POLICY IF EXISTS feed_likes_all ON public.feed_likes;
CREATE POLICY feed_likes_select ON public.feed_likes
  FOR SELECT TO authenticated USING (true);
CREATE POLICY feed_likes_insert ON public.feed_likes
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY feed_likes_delete ON public.feed_likes
  FOR DELETE TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS feed_reposts_all ON public.feed_reposts;
CREATE POLICY feed_reposts_select ON public.feed_reposts
  FOR SELECT TO authenticated USING (true);
CREATE POLICY feed_reposts_insert ON public.feed_reposts
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY feed_reposts_delete ON public.feed_reposts
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- 2. Add device E2EE public key (ECDH P-256 JWK, public fields only) to profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS e2ee_public_key text;

-- 3. Auto-clear messages and ephemeral chat metadata older than 48 hours
CREATE OR REPLACE FUNCTION public.purge_expired_messages() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.messages
  WHERE created_at < now() - interval '48 hours';

  DELETE FROM public.notifications
  WHERE kind IN (
    'new_message',
    'message_reaction',
    'message_reply',
    'message_deleted_for_me',
    'message_deleted_for_all',
    'message_edited',
    'message_starred',
    'chat_pinned_message'
  )
    AND created_at < now() - interval '48 hours';
END $$;

DO $$ BEGIN
  PERFORM cron.schedule(
    'purge-expired-messages-hourly',
    '0 * * * *',
    'SELECT public.purge_expired_messages();'
  );
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- 4. Update get_chats & get_chat to purge >48h messages and expose peer E2EE public keys
CREATE OR REPLACE FUNCTION public.get_chats() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.purge_expired_messages();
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
        'other_e2ee_public_key', o.e2ee_public_key,
        'paper_id', c.paper_id,
        'last', (
          SELECT body FROM messages m
          WHERE m.chat_id = c.id
            AND m.created_at >= now() - interval '48 hours'
          ORDER BY m.id DESC LIMIT 1
        ),
        'last_at', COALESCE((
          SELECT created_at FROM messages m
          WHERE m.chat_id = c.id
            AND m.created_at >= now() - interval '48 hours'
          ORDER BY m.id DESC LIMIT 1
        ), c.created_at)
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
  PERFORM public.purge_expired_messages();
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
    'other_e2ee_public_key', o.e2ee_public_key,
    'other_interests', to_jsonb(o.interests),
    'other_starter', o.starter_prompt,
    'paper_body', CASE WHEN c.paper_id IS NOT NULL THEN p.body ELSE NULL END,
    'blocked', is_blocked_between(auth.uid(), o.id),
    'me', auth.uid()
  );
END $$;

-- 5. Update send_message to support E2EE ciphertext payloads without leaking/false-positiving
CREATE OR REPLACE FUNCTION public.send_message(p_chat uuid, p_body text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c chats; me profiles; body text := trim(p_body); mid bigint; other uuid; total int; is_e2ee boolean;
BEGIN
  me := require_active();
  SELECT * INTO c FROM chats WHERE id = p_chat AND me.id IN (user_a, user_b);
  IF c.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  other := CASE WHEN c.user_a = me.id THEN c.user_b ELSE c.user_a END;
  IF is_blocked_between(me.id, other) THEN RAISE EXCEPTION 'not_found'; END IF;
  IF char_length(body) = 0 THEN RAISE EXCEPTION 'too_short'; END IF;

  is_e2ee := body LIKE 'e2ee:v1:%';
  SELECT count(*) INTO total FROM messages WHERE chat_id = c.id;
  IF NOT is_e2ee AND contains_contact_info(body) AND total < cfg_int('contact_unlock_messages') THEN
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
      NULL,
      jsonb_build_object('chat_id', c.id)
    );
  END IF;
  RETURN mid;
END $$;

-- 6. Private Storage Bucket for encrypted voice notes (max 5 MB per file)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('voice-notes', 'voice-notes', false, 5242880)
ON CONFLICT (id) DO NOTHING;
