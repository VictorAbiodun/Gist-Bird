'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { allowedDomains } from '@/lib/supabase/env';
import { isSchoolEmailDomain } from '@/lib/schoolEmail';
import { friendlyError } from '@/lib/errors';
import { PICKABLE_SPOTS } from '@/lib/campus';

const schema = z.object({
  displayName: z.string().trim().min(2, 'Use at least 2 characters.').max(24, 'Keep it to 24 characters.'),
  nameMode: z.enum(['real', 'alias']),
  scarf: z.enum(['green', 'lemon', 'coral', 'slate', 'ink']),
  avatar: z.string().optional().default('/avatars/avatar-01.svg'),
  birdName: z.string().trim().min(2, 'Bird name must have at least 2 characters.').max(24, 'Keep bird name to 24 characters.').optional().default('Chief Coo'),
  interests: z.array(z.string().max(30)).max(5),
  spot: z.string().nullable(),
  starter: z.string().trim().max(120).nullable(),
  userTag: z.string().trim().max(30).optional(),
  university: z.string().trim().max(80).optional(),
  country: z.string().trim().max(50).optional(),
  age: z.string().trim().max(30).optional(),
  gender: z.string().trim().max(30).optional(),
  photoUrl: z.string().max(120000).optional(),
  accountType: z.enum(['student', 'graduate', 'general']).optional(),
});
export type ProfileInput = z.infer<typeof schema>;

export async function saveProfile(input: ProfileInput): Promise<{ error?: string }> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;
  if (v.spot && !PICKABLE_SPOTS.some((s) => s.id === v.spot)) return { error: 'Pick a shared spot.' };
  
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'You are not signed in.' };

  const { error } = await supabase.rpc('save_profile', {
    p_display_name: v.displayName,
    p_name_mode: v.nameMode,
    p_scarf: v.scarf,
    p_interests: v.interests,
    p_spot: v.spot,
    p_starter: v.starter,
    p_avatar: v.avatar || '/avatars/avatar-01.svg',
  });
  if (error) return { error: friendlyError(error) };

  // Persist bird name & extended profile metadata via admin client
  const admin = createAdminClient();
  const userMeta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const resolvedAccountType =
    v.accountType ??
    (userMeta.account_type === 'graduate' || userMeta.account_type === 'general'
      ? userMeta.account_type
      : 'student');

  const emailIsSchool = user.email ? isSchoolEmailDomain(user.email, allowedDomains()) : false;
  const resolvedVerified =
    resolvedAccountType !== 'general' &&
    (Boolean(userMeta.school_verified) || emailIsSchool);

  const rawTag =
    v.userTag !== undefined
      ? v.userTag
      : typeof userMeta.user_tag === 'string' && userMeta.user_tag
      ? userMeta.user_tag
      : v.displayName;
  const cleanTag =
    rawTag
      .toLowerCase()
      .replace(/^@+/, '')
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 24) || `bird_${user.id.slice(0, 6)}`;

  const resolvedUni = resolvedAccountType === 'general' ? null : v.university || null;

  const profileUpdates: Record<string, string | boolean | null> = {
    account_type: resolvedAccountType,
    school_verified: resolvedVerified,
    user_tag: cleanTag,
  };
  if (v.birdName) profileUpdates.bird_name = v.birdName.trim();
  if (v.university !== undefined || resolvedAccountType === 'general') {
    profileUpdates.university = resolvedUni;
  }
  if (v.photoUrl !== undefined) profileUpdates.photo_url = v.photoUrl || null;
  if (resolvedVerified && user.email && emailIsSchool) {
    profileUpdates.verified_school_email = user.email;
  }

  const { error: profErr } = await admin
    .from('profiles')
    .update(profileUpdates)
    .eq('id', user.id);
  if (profErr && v.birdName) {
    await admin
      .from('profiles')
      .update({ bird_name: v.birdName.trim() })
      .eq('id', user.id);
  }

  // Never store base64 photo_url inside auth user_metadata (bloats JWT cookies past 16 KB -> HTTP 431).
  // Photos are stored strictly in profiles.photo_url.
  const metaUpdates: Record<string, unknown> = {
    account_type: resolvedAccountType,
    school_verified: resolvedVerified,
    user_tag: cleanTag,
    photo_url: null,
  };
  if (resolvedAccountType === 'general') metaUpdates.university = '';
  else if (v.university !== undefined) metaUpdates.university = v.university;
  if (v.country !== undefined) metaUpdates.country = v.country;
  if (v.age !== undefined) metaUpdates.age = v.age;
  if (v.gender !== undefined) metaUpdates.gender = v.gender;

  await admin.auth.admin.updateUserById(user.id, {
    user_metadata: {
      ...userMeta,
      ...metaUpdates,
    },
  });

  revalidatePath('/', 'layout');
  return {};
}

export async function finishOnboarding(input: ProfileInput) {
  const r = await saveProfile(input);
  if (r.error) return r;
  redirect('/home');
}

export async function deleteAccount() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/welcome');
  await supabase.auth.signOut();
  await createAdminClient().auth.admin.deleteUser(user.id); // cascades to profile, papers, chats, messages
  redirect('/welcome');
}
