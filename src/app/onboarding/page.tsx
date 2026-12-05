import { redirect } from 'next/navigation';
import { getProfile } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { ProfileWizard } from '@/components/ProfileWizard';
import type { AccountType } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function Onboarding() {
  if (await getProfile()) redirect('/home');
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const rawType = typeof meta.account_type === 'string' ? meta.account_type : 'student';
  const accountType: AccountType =
    rawType === 'graduate' || rawType === 'general' ? rawType : 'student';

  return <ProfileWizard initial={{ accountType }} />;
}
