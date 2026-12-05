'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { friendlyError } from '@/lib/errors';

const reportSchema = z.object({
  reason: z.enum(['money', 'contact', 'rude', 'uncomfortable', 'other']),
  details: z.string().max(500).optional(),
  paperId: z.string().uuid().nullable().optional(),
  chatId: z.string().uuid().nullable().optional(),
  postId: z.string().uuid().nullable().optional(),
  block: z.boolean(),
});

export async function reportUser(input: z.infer<typeof reportSchema>): Promise<{ error?: string }> {
  const p = reportSchema.safeParse(input);
  if (!p.success) return { error: 'Pick what happened.' };
  const v = p.data;
  if (!v.paperId && !v.chatId && !v.postId) {
    return { error: 'We could not tell who this is about.' };
  }

  if (v.postId) {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    const admin = createAdminClient();
    const { data: post } = await admin
      .from('feed_posts')
      .select('author_id')
      .eq('id', v.postId)
      .maybeSingle();

    if (!post) return { error: 'Post not found.' };
    if (post.author_id === user.id) return { error: 'You cannot report your own post.' };

    const detailPrefix = `[Feed post ${v.postId}]`;
    const fullDetails = v.details ? `${detailPrefix} ${v.details}`.slice(0, 500) : detailPrefix;

    const { error } = await admin.from('reports').insert({
      reporter_id: user.id,
      reported_id: post.author_id,
      reason: v.reason,
      details: fullDetails,
    });
    if (error) return { error: friendlyError(error) };

    if (v.block) {
      await admin
        .from('blocks')
        .upsert({ blocker_id: user.id, blocked_id: post.author_id }, { onConflict: 'blocker_id,blocked_id' });
    }

    revalidatePath('/feed');
    revalidatePath('/chats');
    revalidatePath('/home');
    return {};
  }

  const { error } = await createClient().rpc('report_user', {
    p_reason: v.reason, p_details: v.details ?? null,
    p_paper: v.paperId ?? null, p_chat: v.chatId ?? null, p_block: v.block,
  });
  revalidatePath('/chats'); revalidatePath('/home');
  return error ? { error: friendlyError(error) } : {};
}

export async function unblockUser(userId: string) {
  await createClient().rpc('unblock_user', { p_user: userId });
  revalidatePath('/settings/blocked');
}
