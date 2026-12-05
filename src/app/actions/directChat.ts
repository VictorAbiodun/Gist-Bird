'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { AccountType, Scarf, UserSearchResult } from '@/lib/types';

export async function searchUsersByUsername(rawQuery: string): Promise<UserSearchResult[]> {
  const clean = rawQuery.trim().replace(/^@+/, '').replace(/[%_,()]/g, '');
  if (!clean) return [];

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return [];

    const admin = createAdminClient();
    const [{ data: blockedByMe }, { data: blockedMe }, { data: rows, error }] = await Promise.all([
      admin.from('blocks').select('blocked_id').eq('blocker_id', user.id),
      admin.from('blocks').select('blocker_id').eq('blocked_id', user.id),
      admin
        .from('profiles')
        .select('id, display_name, user_tag, avatar, photo_url, scarf, university, account_type, school_verified, status')
        .neq('id', user.id)
        .eq('status', 'active')
        .or(`user_tag.ilike.%${clean}%,display_name.ilike.%${clean}%`)
        .limit(16),
    ]);

    if (error || !rows) return [];

    const blocked = new Set<string>([
      ...(blockedByMe ?? []).map((b) => b.blocked_id as string),
      ...(blockedMe ?? []).map((b) => b.blocker_id as string),
    ]);

    return rows
      .filter((r) => !blocked.has(r.id as string))
      .map((r) => {
        const accountType = (
          r.account_type === 'graduate' || r.account_type === 'general'
            ? r.account_type
            : 'student'
        ) as AccountType;
        const verified = accountType !== 'general' && Boolean(r.school_verified);
        return {
          id: r.id as string,
          display_name: r.display_name as string,
          user_tag: typeof r.user_tag === 'string' ? r.user_tag : null,
          avatar: typeof r.avatar === 'string' ? r.avatar : null,
          photo_url: typeof r.photo_url === 'string' ? r.photo_url : null,
          scarf: (r.scarf as Scarf) ?? 'green',
          university: verified && typeof r.university === 'string' ? r.university : null,
          account_type: accountType,
          school_verified: verified,
        };
      });
  } catch (err) {
    console.warn('searchUsersByUsername error:', err);
    return [];
  }
}

export async function startOrOpenDirectChat(
  targetUserId: string
): Promise<{ chatId?: string; error?: string }> {
  if (!targetUserId) return { error: 'Invalid user.' };

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };
    if (user.id === targetUserId) return { error: 'You cannot message yourself.' };

    const admin = createAdminClient();
    const [{ data: blocked }, { data: targetProfile }] = await Promise.all([
      admin
        .from('blocks')
        .select('blocker_id')
        .or(
          `and(blocker_id.eq.${user.id},blocked_id.eq.${targetUserId}),and(blocker_id.eq.${targetUserId},blocked_id.eq.${user.id})`
        )
        .limit(1),
      admin.from('profiles').select('id, status').eq('id', targetUserId).maybeSingle(),
    ]);

    if (blocked && blocked.length > 0) {
      return { error: 'Cannot start a chat with this person.' };
    }
    if (!targetProfile || targetProfile.status !== 'active') {
      return { error: 'User not found.' };
    }

    // Reuse existing unified chat if the pair already has one
    const { data: existing } = await admin
      .from('chats')
      .select('id')
      .or(
        `and(user_a.eq.${user.id},user_b.eq.${targetUserId}),and(user_a.eq.${targetUserId},user_b.eq.${user.id})`
      )
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      return { chatId: existing.id as string };
    }

    const { data: created, error } = await admin
      .from('chats')
      .insert({
        paper_id: null,
        user_a: user.id,
        user_b: targetUserId,
      })
      .select('id')
      .single();

    if (error || !created?.id) {
      // Handle race condition on chats_unique_pair_idx gracefully
      const { data: retry } = await admin
        .from('chats')
        .select('id')
        .or(
          `and(user_a.eq.${user.id},user_b.eq.${targetUserId}),and(user_a.eq.${targetUserId},user_b.eq.${user.id})`
        )
        .limit(1)
        .maybeSingle();
      if (retry?.id) return { chatId: retry.id as string };
      return { error: 'Could not start chat right now.' };
    }

    revalidatePath('/chats');
    return { chatId: created.id as string };
  } catch (err) {
    console.warn('startOrOpenDirectChat error:', err);
    return { error: 'Could not start chat right now.' };
  }
}
