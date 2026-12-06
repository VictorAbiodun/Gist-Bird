-- Persistent per-user E2EE keypair sync (strictly self-only RLS).
-- Prevents random key regeneration when users clear cookies, switch between
-- Safari/Chrome/PWA, or open the app from an in-app browser, while keeping all
-- message bodies in public.messages end-to-end AES-256-GCM ciphertext.

CREATE TABLE IF NOT EXISTS public.user_e2ee_keys (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  public_key_jwk text NOT NULL,
  private_key_jwk text NOT NULL,
  fingerprint text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_e2ee_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_e2ee_keys_own ON public.user_e2ee_keys;
CREATE POLICY user_e2ee_keys_own
  ON public.user_e2ee_keys
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
