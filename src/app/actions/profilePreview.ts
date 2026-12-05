'use server';

import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getFriendProfilePreview } from '@/lib/data';
import type { ProfilePreviewData } from '@/components/ProfilePreviewModal';

const uuidSchema = z.string().uuid();

export async function fetchFriendProfilePreview(
  userId: string
): Promise<ProfilePreviewData | null> {
  if (!uuidSchema.safeParse(userId).success) return null;

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  if (user.id !== userId) {
    const admin = createAdminClient();
    const { data: blocked } = await admin
      .from('blocks')
      .select('blocker_id')
      .or(
        `and(blocker_id.eq.${user.id},blocked_id.eq.${userId}),and(blocker_id.eq.${userId},blocked_id.eq.${user.id})`
      )
      .limit(1);
    if (blocked && blocked.length > 0) return null;
  }

  return getFriendProfilePreview(userId);
}
