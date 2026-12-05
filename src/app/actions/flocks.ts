'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasContactInfo } from '@/lib/contentFilter';

const uuidSchema = z.string().uuid();

const createFlockSchema = z.object({
  name: z.string().trim().min(2, 'Flock name must be 2–48 characters.').max(48, 'Keep Flock name under 48 characters.'),
  description: z.string().trim().max(160).optional(),
  scarf: z.enum(['green', 'lemon', 'coral', 'slate', 'ink']).default('green'),
  memberIds: z.array(uuidSchema).min(1, 'Pick at least 1 friend to start a Flock.').max(49, 'Max 50 people per Flock.'),
});

const sendFlockMsgSchema = z.object({
  flockId: uuidSchema,
  body: z.string().trim().min(1).max(50000),
});

async function getMemberRole(
  admin: ReturnType<typeof createAdminClient>,
  flockId: string,
  userId: string
): Promise<'admin' | 'member' | null> {
  if (!uuidSchema.safeParse(flockId).success) return null;
  const { data } = await admin
    .from('flock_members')
    .select('role')
    .eq('flock_id', flockId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!data) return null;
  return data.role === 'admin' ? 'admin' : 'member';
}

export async function createFlock(
  input: z.input<typeof createFlockSchema>
): Promise<{ flockId?: string; error?: string }> {
  const parsed = createFlockSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid Flock details.' };
  }

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    const admin = createAdminClient();
    const uniqueInvitees = Array.from(
      new Set(parsed.data.memberIds.filter((id) => id !== user.id))
    ).slice(0, 49);

    if (uniqueInvitees.length === 0) {
      return { error: 'Add at least 1 other person to your Flock.' };
    }

    // Filter out blocked users & validate active profiles
    const [{ data: blockedByMe }, { data: blockedMe }, { data: validProfiles }] = await Promise.all([
      admin.from('blocks').select('blocked_id').eq('blocker_id', user.id),
      admin.from('blocks').select('blocker_id').eq('blocked_id', user.id),
      admin
        .from('profiles')
        .select('id')
        .in('id', uniqueInvitees)
        .eq('status', 'active'),
    ]);

    const blockedSet = new Set<string>([
      ...(blockedByMe ?? []).map((b) => b.blocked_id as string),
      ...(blockedMe ?? []).map((b) => b.blocker_id as string),
    ]);
    const validSet = new Set<string>((validProfiles ?? []).map((p) => p.id as string));
    const filteredMembers = uniqueInvitees.filter(
      (id) => validSet.has(id) && !blockedSet.has(id)
    );

    if (filteredMembers.length === 0) {
      return { error: 'None of the selected people could be added.' };
    }

    const { data: flock, error: flockErr } = await admin
      .from('flocks')
      .insert({
        name: parsed.data.name,
        description: parsed.data.description || null,
        scarf: parsed.data.scarf,
        creator_id: user.id,
      })
      .select('id, name')
      .single();

    if (flockErr || !flock?.id) {
      return { error: 'Could not create Flock right now.' };
    }

    const memberRows = [
      { flock_id: flock.id, user_id: user.id, role: 'admin' },
      ...filteredMembers.map((uid) => ({
        flock_id: flock.id,
        user_id: uid,
        role: 'member',
      })),
    ];

    const { error: memErr } = await admin.from('flock_members').insert(memberRows);
    if (memErr) {
      await admin.from('flocks').delete().eq('id', flock.id);
      return { error: 'Could not add Flock members.' };
    }

    const { data: myProfile } = await admin
      .from('profiles')
      .select('display_name, avatar, photo_url')
      .eq('id', user.id)
      .maybeSingle();

    const creatorName = myProfile?.display_name || 'Someone';
    const creatorAvatar = myProfile?.photo_url || myProfile?.avatar || '/icons/icon.svg';

    await admin.from('notifications').insert(
      filteredMembers.map((uid) => ({
        user_id: uid,
        kind: 'new_message',
        title: `${creatorName} · ${flock.name}`,
        body: `${creatorName} added you to a new Flock`,
        data: {
          flock_id: flock.id,
          sender_name: `${creatorName} · ${flock.name}`,
          sender_avatar: creatorAvatar,
          body: `Added you to ${flock.name}`,
        },
      }))
    );

    revalidatePath('/chats');
    return { flockId: flock.id as string };
  } catch (err) {
    console.warn('createFlock error:', err);
    return { error: 'Could not create Flock.' };
  }
}

export async function sendFlockMessage(input: {
  flockId: string;
  body: string;
}): Promise<{ messageId?: number; error?: string }> {
  const parsed = sendFlockMsgSchema.safeParse(input);
  if (!parsed.success) return { error: 'Write something first.' };

  const isVoice = parsed.data.body.startsWith('__gb_voice_v1__:');
  if (!isVoice && hasContactInfo(parsed.data.body)) {
    return { error: 'Keep phone numbers, handles, and links out of Flock messages.' };
  }

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    const admin = createAdminClient();
    const role = await getMemberRole(admin, parsed.data.flockId, user.id);
    if (!role) return { error: 'Flock not found.' };

    const { data: inserted, error } = await admin
      .from('flock_messages')
      .insert({
        flock_id: parsed.data.flockId,
        sender_id: user.id,
        body: parsed.data.body,
      })
      .select('id')
      .single();

    if (error || !inserted?.id) {
      return { error: 'Could not send message.' };
    }

    const messageId = Number(inserted.id);

    // Notify other members of the Flock
    try {
      const [{ data: flock }, { data: senderProfile }, { data: otherMembers }] =
        await Promise.all([
          admin.from('flocks').select('name').eq('id', parsed.data.flockId).maybeSingle(),
          admin
            .from('profiles')
            .select('display_name, avatar, photo_url')
            .eq('id', user.id)
            .maybeSingle(),
          admin
            .from('flock_members')
            .select('user_id')
            .eq('flock_id', parsed.data.flockId)
            .neq('user_id', user.id),
        ]);

      if (otherMembers && otherMembers.length > 0) {
        const senderName = senderProfile?.display_name?.trim() || 'Campus friend';
        const flockName = flock?.name || 'Flock';
        const senderAvatar =
          senderProfile?.photo_url || senderProfile?.avatar || '/icons/icon.svg';
        const previewText = isVoice ? '🎤 Voice note' : parsed.data.body;

        await admin.from('notifications').insert(
          otherMembers.map((m) => ({
            user_id: m.user_id,
            kind: 'new_message',
            title: `${senderName} · ${flockName}`,
            body: previewText,
            data: {
              flock_id: parsed.data.flockId,
              sender_name: `${senderName} · ${flockName}`,
              sender_avatar: senderAvatar,
              body: previewText,
            },
          }))
        );
      }
    } catch {
      // Notification failure shouldn't fail message delivery
    }

    return { messageId };
  } catch (err) {
    console.warn('sendFlockMessage error:', err);
    return { error: 'Could not send message.' };
  }
}

export async function addFlockMembers(input: {
  flockId: string;
  userIds: string[];
}): Promise<{ added?: number; error?: string }> {
  if (!uuidSchema.safeParse(input.flockId).success) return { error: 'Invalid Flock.' };

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    const admin = createAdminClient();
    const role = await getMemberRole(admin, input.flockId, user.id);
    if (!role) return { error: 'Flock not found.' };

    const cleanIds = Array.from(
      new Set(input.userIds.filter((id) => uuidSchema.safeParse(id).success && id !== user.id))
    );
    if (cleanIds.length === 0) return { error: 'Select someone to add.' };

    const [{ data: existingMembers }, { data: blockedByMe }, { data: blockedMe }, { data: flock }] =
      await Promise.all([
        admin.from('flock_members').select('user_id').eq('flock_id', input.flockId),
        admin.from('blocks').select('blocked_id').eq('blocker_id', user.id),
        admin.from('blocks').select('blocker_id').eq('blocked_id', user.id),
        admin.from('flocks').select('name').eq('id', input.flockId).maybeSingle(),
      ]);

    const existingSet = new Set((existingMembers ?? []).map((m) => m.user_id as string));
    const blockedSet = new Set<string>([
      ...(blockedByMe ?? []).map((b) => b.blocked_id as string),
      ...(blockedMe ?? []).map((b) => b.blocker_id as string),
    ]);

    const remainingSlots = Math.max(0, 50 - existingSet.size);
    const toAdd = cleanIds
      .filter((id) => !existingSet.has(id) && !blockedSet.has(id))
      .slice(0, remainingSlots);

    if (toAdd.length === 0) {
      return { error: remainingSlots === 0 ? 'Flock is full (max 50 people).' : 'Already in this Flock.' };
    }

    await admin.from('flock_members').upsert(
      toAdd.map((uid) => ({ flock_id: input.flockId, user_id: uid, role: 'member' })),
      { onConflict: 'flock_id,user_id', ignoreDuplicates: true }
    );

    const { data: myProfile } = await admin
      .from('profiles')
      .select('display_name, avatar, photo_url')
      .eq('id', user.id)
      .maybeSingle();
    const adderName = myProfile?.display_name || 'Someone';
    const adderAvatar = myProfile?.photo_url || myProfile?.avatar || '/icons/icon.svg';
    const flockName = flock?.name || 'a Flock';

    await admin.from('notifications').insert(
      toAdd.map((uid) => ({
        user_id: uid,
        kind: 'new_message',
        title: `${adderName} · ${flockName}`,
        body: `${adderName} added you to ${flockName}`,
        data: {
          flock_id: input.flockId,
          sender_name: `${adderName} · ${flockName}`,
          sender_avatar: adderAvatar,
          body: `Added you to ${flockName}`,
        },
      }))
    );

    revalidatePath(`/flock/${input.flockId}`);
    revalidatePath('/chats');
    return { added: toAdd.length };
  } catch (err) {
    console.warn('addFlockMembers error:', err);
    return { error: 'Could not add members.' };
  }
}

export async function renameFlock(input: {
  flockId: string;
  name: string;
  description?: string | null;
}): Promise<{ error?: string }> {
  const name = input.name.trim();
  if (!uuidSchema.safeParse(input.flockId).success) return { error: 'Invalid Flock.' };
  if (name.length < 2 || name.length > 48) {
    return { error: 'Flock name must be 2–48 characters.' };
  }

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    const admin = createAdminClient();
    const role = await getMemberRole(admin, input.flockId, user.id);
    if (role !== 'admin') return { error: 'Only Flock admins can rename this Flock.' };

    const desc = input.description?.trim().slice(0, 160) || null;
    await admin
      .from('flocks')
      .update({ name, description: desc })
      .eq('id', input.flockId);

    revalidatePath(`/flock/${input.flockId}`);
    revalidatePath('/chats');
    return {};
  } catch {
    return { error: 'Could not update Flock.' };
  }
}

export async function leaveFlock(flockId: string): Promise<{ error?: string }> {
  if (!uuidSchema.safeParse(flockId).success) return { error: 'Invalid Flock.' };

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    const admin = createAdminClient();
    const role = await getMemberRole(admin, flockId, user.id);
    if (!role) return { error: 'Flock not found.' };

    await admin
      .from('flock_members')
      .delete()
      .eq('flock_id', flockId)
      .eq('user_id', user.id);

    const { data: remaining } = await admin
      .from('flock_members')
      .select('user_id, role')
      .eq('flock_id', flockId)
      .order('joined_at', { ascending: true });

    if (!remaining || remaining.length === 0) {
      await admin.from('flocks').delete().eq('id', flockId);
    } else if (!remaining.some((m) => m.role === 'admin')) {
      await admin
        .from('flock_members')
        .update({ role: 'admin' })
        .eq('flock_id', flockId)
        .eq('user_id', remaining[0].user_id);
    }

    revalidatePath('/chats');
    return {};
  } catch {
    return { error: 'Could not leave Flock.' };
  }
}

export async function markFlockRead(flockId: string): Promise<void> {
  if (!uuidSchema.safeParse(flockId).success) return;
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    const admin = createAdminClient();
    const role = await getMemberRole(admin, flockId, user.id);
    if (!role) return;

    await admin
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .eq('kind', 'new_message')
      .filter('data->>flock_id', 'eq', flockId)
      .is('read_at', null);
  } catch {
    // ignore
  }
}
