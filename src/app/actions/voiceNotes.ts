'use server';

import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSafeVoicePath } from '@/lib/security';

const uuidSchema = z.string().uuid();
const MAX_VOICE_BYTES = 10 * 1024 * 1024; // 10 MB (up to 5 minutes)

async function assertChatParticipant(
  admin: ReturnType<typeof createAdminClient>,
  chatId: string,
  userId: string
): Promise<boolean> {
  if (!uuidSchema.safeParse(chatId).success) return false;
  const [{ data: chat }, { data: flockMember }] = await Promise.all([
    admin.from('chats').select('id, user_a, user_b').eq('id', chatId).maybeSingle(),
    admin
      .from('flock_members')
      .select('user_id')
      .eq('flock_id', chatId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);
  return Boolean(
    (chat && (chat.user_a === userId || chat.user_b === userId)) || flockMember
  );
}

export async function uploadVoiceNote(
  formData: FormData
): Promise<{ path?: string; error?: string }> {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    const chatId = String(formData.get('chatId') ?? '');
    const file = formData.get('file');
    if (!(file instanceof Blob)) {
      return { error: 'Missing voice audio.' };
    }
    if (file.size <= 0 || file.size > MAX_VOICE_BYTES) {
      return { error: 'Voice note must be under 10 MB.' };
    }

    const admin = createAdminClient();
    if (!(await assertChatParticipant(admin, chatId, user.id))) {
      return { error: 'Chat not found.' };
    }

    const objectPath = `${chatId}/${crypto.randomUUID()}.enc`;
    const buffer = Buffer.from(await file.arrayBuffer());

    const { error } = await admin.storage
      .from('voice-notes')
      .upload(objectPath, buffer, {
        contentType: 'application/octet-stream',
        upsert: false,
      });

    if (error) {
      return { error: 'Could not upload voice note.' };
    }

    return { path: objectPath };
  } catch (err) {
    console.warn('uploadVoiceNote error:', err);
    return { error: 'Could not upload voice note.' };
  }
}

export async function getVoiceNoteUrl(
  chatId: string,
  path: string
): Promise<{ url?: string; error?: string }> {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: 'Not signed in.' };

    if (!isSafeVoicePath(chatId, path)) {
      return { error: 'Invalid voice path.' };
    }

    const admin = createAdminClient();
    if (!(await assertChatParticipant(admin, chatId, user.id))) {
      return { error: 'Chat not found.' };
    }

    const { data, error } = await admin.storage
      .from('voice-notes')
      .createSignedUrl(path, 300);

    if (error || !data?.signedUrl) {
      return { error: 'Voice note unavailable.' };
    }

    return { url: data.signedUrl };
  } catch (err) {
    console.warn('getVoiceNoteUrl error:', err);
    return { error: 'Voice note unavailable.' };
  }
}
