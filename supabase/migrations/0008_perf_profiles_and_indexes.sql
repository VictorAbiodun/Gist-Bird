-- Performance migration: denormalize frequent profile display columns + index notifications JSONB chat_id lookups

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS university text,
  ADD COLUMN IF NOT EXISTS user_tag text,
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

-- Backfill existing values from auth.users.raw_user_meta_data
UPDATE public.profiles p
SET
  university   = COALESCE(p.university, u.raw_user_meta_data->>'university'),
  user_tag     = COALESCE(p.user_tag, u.raw_user_meta_data->>'user_tag'),
  photo_url    = COALESCE(p.photo_url, u.raw_user_meta_data->>'photo_url'),
  last_seen_at = COALESCE(p.last_seen_at, NULLIF(u.raw_user_meta_data->>'last_seen_at', '')::timestamptz, u.last_sign_in_at)
FROM auth.users u
WHERE p.id = u.id;

-- Indexes for fast chat metadata & notification lookups
CREATE INDEX IF NOT EXISTS notifications_kind_chat_idx
  ON public.notifications (kind, (data->>'chat_id'));

CREATE INDEX IF NOT EXISTS notifications_user_kind_created_idx
  ON public.notifications (user_id, kind, created_at DESC);
