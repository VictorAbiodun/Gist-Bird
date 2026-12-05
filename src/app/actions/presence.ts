'use server';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function touchLastSeen(): Promise<void> {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    const now = new Date().toISOString();
    const admin = createAdminClient();
    await Promise.allSettled([
      admin.from('profiles').update({ last_seen_at: now }).eq('id', user.id),
      admin.auth.admin.updateUserById(user.id, {
        user_metadata: {
          ...(user.user_metadata ?? {}),
          last_seen_at: now,
        },
      }),
    ]);
  } catch {
    // non-critical
  }
}
