import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const uuidSchema = z.string().uuid();
const MAX_VOICE_BYTES = 10 * 1024 * 1024; // 10 MB (up to 5 minutes)

export async function POST(request: Request) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
    }

    const formData = await request.formData();
    const chatId = String(formData.get('chatId') ?? '');
    const file = formData.get('file');

    if (!uuidSchema.safeParse(chatId).success) {
      return NextResponse.json({ error: 'Invalid chat.' }, { status: 400 });
    }
    if (!(file instanceof Blob) || file.size <= 0) {
      return NextResponse.json({ error: 'Missing voice audio.' }, { status: 400 });
    }
    if (file.size > MAX_VOICE_BYTES) {
      return NextResponse.json({ error: 'Voice note is too large (max 10 MB).' }, { status: 400 });
    }

    const admin = createAdminClient();
    const [{ data: chat }, { data: flockMember }] = await Promise.all([
      admin.from('chats').select('id, user_a, user_b').eq('id', chatId).maybeSingle(),
      admin
        .from('flock_members')
        .select('user_id')
        .eq('flock_id', chatId)
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);

    const isChatMember = Boolean(chat && (chat.user_a === user.id || chat.user_b === user.id));
    if (!isChatMember && !flockMember) {
      return NextResponse.json({ error: 'Chat not found.' }, { status: 403 });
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
      console.error('Voice storage upload error:', error);
      return NextResponse.json({ error: 'Could not save voice note audio.' }, { status: 500 });
    }

    return NextResponse.json({ path: objectPath });
  } catch (err) {
    console.error('POST /api/voice-notes/upload error:', err);
    return NextResponse.json({ error: 'Could not upload voice note.' }, { status: 500 });
  }
}
