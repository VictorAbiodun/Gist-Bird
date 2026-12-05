'use server';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isValidPublicEcdhJwk } from '@/lib/security';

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
