import { redirect } from 'next/navigation';
import { getProfile } from '@/lib/data';
import { Header, Notice } from '@/components/ui';
import { VerifySchoolEmailForm } from '@/components/AuthForms';
import { VerifiedBadge } from '@/components/VerifiedBadge';

export default async function VerifySchoolPage() {
  const profile = await getProfile();
  if (!profile) redirect('/onboarding');

  const isVerified = Boolean(profile.school_verified);
  const role = profile.account_type === 'graduate' ? 'graduate' : 'student';

  return (
    <main className="min-h-dvh bg-bg pb-10">
      <Header title="School Verification" back="/settings" />
      <div className="space-y-4 px-5 pt-2">
        {isVerified ? (
          <div className="space-y-3 rounded-card border border-line bg-surface p-5">
            <VerifiedBadge accountType={profile.account_type} verified showLabel size={18} />
            <h2 className="font-display text-[18px] font-bold text-ink">
              You&rsquo;re verified!
            </h2>
            <p className="text-[14px] text-muted">
              Your university badge is active on your profile, chats, and feed posts.
              {profile.verified_school_email ? ` (${profile.verified_school_email})` : ''}
            </p>
          </div>
        ) : (
          <>
            <Notice tone="info" title="Earn your University Badge">
              Students and graduates who signed in without a school email can verify their university email here anytime to unlock their verification badge.
            </Notice>
            <VerifySchoolEmailForm defaultRole={role} />
          </>
        )}
      </div>
    </main>
  );
}
