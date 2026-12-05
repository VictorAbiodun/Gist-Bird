'use server';

import { getFriendProfilePreview } from '@/lib/data';
import type { ProfilePreviewData } from '@/components/ProfilePreviewModal';

export async function fetchFriendProfilePreview(
  userId: string
): Promise<ProfilePreviewData | null> {
  return getFriendProfilePreview(userId);
}
