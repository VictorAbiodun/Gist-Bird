'use server';

import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isValidPublicEcdhJwk } from '@/lib/security';

const uuidSchema = z.string().uuid();

export interface SyncedKeyRecord {
  publicKeyJwk: string;
  privateKeyJwk: string;
  fingerprint: string;
}

export async function publishE2eePublicKey(
  publicKeyJwk: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPublicEcdhJwk(publicKeyJwk)) {
    return { ok: false, error: 'Invalid public encryption key.' };
  }

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Not signed in.' };

    const admin = createAdminClient();
    const { error } = await admin
      .from('profiles')
      .update({ e2ee_public_key: publicKeyJwk })
      .eq('id', user.id);

    if (error) return { ok: false, error: 'Could not publish encryption key.' };
    return { ok: true };
  } catch (err) {
    console.warn('publishE2eePublicKey error:', err);
    return { ok: false, error: 'Could not publish encryption key.' };
  }
}

export async function fetchUserE2eeKeypair(): Promise<SyncedKeyRecord | null> {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    const { data, error } = await supabase
      .from('user_e2ee_keys')
      .select('public_key_jwk, private_key_jwk, fingerprint')
      .eq('user_id', user.id)
      .maybeSingle();

    if (error || !data?.public_key_jwk || !data?.private_key_jwk) return null;
    return {
      publicKeyJwk: data.public_key_jwk as string,
      privateKeyJwk: data.private_key_jwk as string,
      fingerprint: data.fingerprint as string,
    };
  } catch {
    return null;
  }
}

export async function syncUserE2eeKeypair(
  input: SyncedKeyRecord
): Promise<{ ok: boolean; keypair?: SyncedKeyRecord }> {
  if (!isValidPublicEcdhJwk(input.publicKeyJwk)) {
    return { ok: false };
  }
  try {
    const parsedPriv = JSON.parse(input.privateKeyJwk) as Record<string, unknown>;
    if (parsedPriv.kty !== 'EC' || parsedPriv.crv !== 'P-256' || typeof parsedPriv.d !== 'string') {
      return { ok: false };
    }
  } catch {
    return { ok: false };
  }

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false };

    // Keep the user's first canonical keypair so clearing cookies or opening another browser never breaks chat history
    const { data: existing } = await supabase
      .from('user_e2ee_keys')
      .select('public_key_jwk, private_key_jwk, fingerprint')
      .eq('user_id', user.id)
      .maybeSingle();

    const canonical: SyncedKeyRecord =
      existing?.public_key_jwk && existing?.private_key_jwk
        ? {
            publicKeyJwk: existing.public_key_jwk as string,
            privateKeyJwk: existing.private_key_jwk as string,
            fingerprint: existing.fingerprint as string,
          }
        : input;

    if (!existing) {
      await supabase.from('user_e2ee_keys').upsert(
        {
          user_id: user.id,
          public_key_jwk: canonical.publicKeyJwk,
          private_key_jwk: canonical.privateKeyJwk,
          fingerprint: canonical.fingerprint,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id', ignoreDuplicates: true }
      );
    }

    const admin = createAdminClient();
    await admin
      .from('profiles')
      .update({ e2ee_public_key: canonical.publicKeyJwk })
      .eq('id', user.id);

    return { ok: true, keypair: canonical };
  } catch {
    return { ok: false };
  }
}

export async function fetchPeerE2eePublicKey(peerId: string): Promise<string | null> {
  if (!uuidSchema.safeParse(peerId).success) return null;
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    const admin = createAdminClient();
    const { data } = await admin
      .from('profiles')
      .select('e2ee_public_key')
      .eq('id', peerId)
      .maybeSingle();
    const pub = data?.e2ee_public_key;
    return typeof pub === 'string' && isValidPublicEcdhJwk(pub) ? pub : null;
  } catch {
    return null;
  }
}
