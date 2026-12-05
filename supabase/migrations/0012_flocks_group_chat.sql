-- Migration 0012: Flocks (Group Chats inside Chats section)

-- 1. Core tables
CREATE TABLE IF NOT EXISTS public.flocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 48),
  description text CHECK (char_length(description) <= 160),
  scarf text NOT NULL DEFAULT 'green' CHECK (scarf IN ('green','lemon','coral','slate','ink')),
  creator_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.flock_members (
  flock_id uuid NOT NULL REFERENCES public.flocks (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flock_id, user_id)
);

CREATE INDEX IF NOT EXISTS flock_members_user_idx
  ON public.flock_members (user_id, flock_id);

CREATE TABLE IF NOT EXISTS public.flock_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flock_id uuid NOT NULL REFERENCES public.flocks (id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 50000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS flock_messages_flock_id_idx
  ON public.flock_messages (flock_id, id DESC);

CREATE INDEX IF NOT EXISTS flock_messages_created_idx
  ON public.flock_messages (created_at);

-- 2. Security-definer membership helper (avoids recursive RLS)
CREATE OR REPLACE FUNCTION public.is_flock_member(p_flock uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.flock_members
    WHERE flock_id = p_flock AND user_id = p_user
  );
$$;

ALTER TABLE public.flocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flock_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flock_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS flocks_member_select ON public.flocks;
CREATE POLICY flocks_member_select ON public.flocks
  FOR SELECT TO authenticated
  USING (public.is_flock_member(id, (SELECT auth.uid())));

DROP POLICY IF EXISTS flock_members_select ON public.flock_members;
CREATE POLICY flock_members_select ON public.flock_members
  FOR SELECT TO authenticated
  USING (public.is_flock_member(flock_id, (SELECT auth.uid())));

DROP POLICY IF EXISTS flock_messages_select ON public.flock_messages;
CREATE POLICY flock_messages_select ON public.flock_messages
  FOR SELECT TO authenticated
  USING (public.is_flock_member(flock_id, (SELECT auth.uid())));

-- 3. Extend 48-hour auto-purge to include Flock messages
CREATE OR REPLACE FUNCTION public.purge_expired_messages() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.messages
  WHERE created_at < now() - interval '48 hours';

  DELETE FROM public.flock_messages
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

-- 4. Enable Realtime inserts on flock_messages
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.flock_messages;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
