'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Avatar } from './ui';
import { Icon } from './Icon';
import { VerifiedBadge } from './VerifiedBadge';
import { UniversityLogo } from './UniversityLogo';
import { extractAgeNumber, findUniversity } from '@/lib/universities';
import { startOrOpenDirectChat } from '@/app/actions/directChat';
import { trackEvent } from '@/lib/analytics';
import type { AccountType } from '@/lib/types';

export interface ProfilePreviewData {
  userId?: string;
  displayName: string;
  userTag?: string;
  avatar?: string;
  photoUrl?: string;
  scarf?: 'green' | 'lemon' | 'coral' | 'slate' | 'ink';
  university?: string;
  accountType?: AccountType;
  schoolVerified?: boolean;
  country?: string;
  age?: string;
  gender?: string;
  bio?: string | null;
  interests: string[];
  spotName?: string;
  xp?: number;
  streak?: number;
  papersSent?: number;
  isOwnProfile?: boolean;
}

export function ProfilePreviewModal({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: ProfilePreviewData;
}) {
  const router = useRouter();
  const [sceneMode, setSceneMode] = useState<'scene' | 'photo'>('scene');
  const [messaging, setMessaging] = useState(false);

  const handleMessage = async () => {
    if (!data.userId || messaging) return;
    setMessaging(true);
    try {
      const res = await startOrOpenDirectChat(data.userId);
      if (res.chatId) {
        trackEvent('direct_chat_started', { source: 'profile_preview' });
        onClose();
        router.push(`/chat/${res.chatId}`);
      }
    } finally {
      setMessaging(false);
    }
  };

  const uni = findUniversity(data.university);
  const ageNum = extractAgeNumber(data.age);
  const displayAvatar = data.photoUrl || data.avatar || '/avatars/avatar-01.svg';
  const handle = `@${(data.userTag || data.displayName).toLowerCase().replace(/[^a-z0-9_]/g, '') || 'bird'}`;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Profile preview"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          transition={{ type: 'spring', damping: 28, stiffness: 320 }}
          className="fixed inset-0 z-50 overflow-y-auto bg-bg"
        >
      <div className="mx-auto min-h-dvh w-full max-w-[480px] pb-10">
        {/* ── Top Hero Scene (Message Tree + Avatar OR Photo) ── */}
        <div className="relative h-[220px] w-full overflow-hidden bg-gradient-to-b from-[#98D4F5] to-[#D4EEFC] dark:from-[#12261C] dark:to-[#0E1A13]">
          {sceneMode === 'scene' ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/assets/message-tree.jpg"
                alt=""
                className="h-full w-full object-cover object-center opacity-95 dark:brightness-75 dark:contrast-105"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-20 bg-gradient-to-t from-bg via-bg/50 to-transparent dark:block" />
              {/* Avatar standing near the tree */}
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-end gap-1.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={data.avatar || '/avatars/avatar-01.svg'}
                  alt=""
                  className="h-16 w-16 object-contain drop-shadow-md"
                />
              </div>
            </>
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-[#DCECF8] dark:bg-[#14241B]">
              <Avatar
                name={data.displayName}
                scarf={data.scarf}
                avatar={displayAvatar}
                size={130}
              />
            </div>
          )}

          {/* Top Floating Controls */}
          <div className="absolute inset-x-0 top-0 flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-line/60 bg-surface/90 text-ink shadow-sm backdrop-blur-md transition active:scale-95"
            >
              <Icon name="back" size={22} />
            </button>

            {/* Segmented [Avatar Scene | Photo] Toggle */}
            <div className="flex items-center gap-1 rounded-full border border-line/60 bg-surface/90 p-1 shadow-sm backdrop-blur-md">
              <button
                type="button"
                onClick={() => setSceneMode('scene')}
                aria-label="Tree avatar view"
                className={`flex h-7 w-9 items-center justify-center rounded-full transition ${
                  sceneMode === 'scene'
                    ? 'bg-[#DCECF9] text-[#1A5A8A] dark:bg-primary/20 dark:text-primary'
                    : 'text-muted'
                }`}
              >
                <Icon name="me" size={16} />
              </button>
              <button
                type="button"
                onClick={() => setSceneMode('photo')}
                aria-label="Photo view"
                className={`flex h-7 w-9 items-center justify-center rounded-full transition ${
                  sceneMode === 'photo'
                    ? 'bg-[#DCECF9] text-[#1A5A8A] dark:bg-primary/20 dark:text-primary'
                    : 'text-muted'
                }`}
              >
                <Icon name="eye" size={16} />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-line/60 bg-surface/90 text-ink shadow-sm backdrop-blur-md transition active:scale-95"
              aria-label="Done"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        </div>

        {/* ── Identity Row ── */}
        <div className="relative px-4">
          <div className="flex items-end justify-between gap-3">
            <div className="flex items-end gap-3 min-w-0">
              <div className="-mt-10 rounded-full border-[4px] border-bg bg-surface shadow-md">
                <Avatar
                  name={data.displayName}
                  scarf={data.scarf}
                  avatar={displayAvatar}
                  size={78}
                />
              </div>
              <div className="min-w-0 pb-0.5">
                <h2 className="truncate font-display text-[22px] font-extrabold leading-6 text-ink">
                  {data.displayName}
                </h2>
                <p className="truncate text-[13px] font-medium text-muted">{handle}</p>
              </div>
            </div>

            {data.isOwnProfile ? (
              <Link
                href="/me/edit"
                onClick={onClose}
                className="mb-1 shrink-0 rounded-full bg-[#0A3B78] px-4 py-2 text-[12px] font-bold text-white shadow-sm transition active:scale-95 dark:bg-primary dark:text-on-primary"
              >
                Customize ✨
              </Link>
            ) : data.userId ? (
              <button
                type="button"
                disabled={messaging}
                onClick={handleMessage}
                className="mb-1 inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[12.5px] font-bold text-on-primary shadow-sm transition active:scale-95 disabled:opacity-60"
              >
                <Icon name="chat" size={14} />
                <span>{messaging ? 'Opening…' : 'Message'}</span>
              </button>
            ) : null}
          </div>

          {data.schoolVerified && data.accountType !== 'general' && (
            <div className="mt-2">
              <VerifiedBadge
                accountType={data.accountType}
                verified={data.schoolVerified}
                showLabel
                size={14}
              />
            </div>
          )}

          {/* ── Two Pill Cards: [Verified University OR Location] & [XP] ── */}
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {data.schoolVerified && data.accountType !== 'general' && (uni || data.university) ? (
              <div className="flex items-center justify-center gap-2 rounded-[16px] border border-line bg-surface px-3 py-3 shadow-xs">
                <UniversityLogo university={uni ?? data.university} size={22} />
                <span className="truncate font-display text-[15px] font-bold text-ink">
                  {uni?.shortName || data.university}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 rounded-[16px] border border-line bg-surface px-3 py-3 shadow-xs">
                <Icon name="globe" size={18} />
                <span className="truncate font-display text-[15px] font-bold text-ink">
                  {data.country || 'Gist Bird'}
                </span>
              </div>
            )}

            <div className="flex items-center justify-center gap-2 rounded-[16px] border border-line bg-surface px-3 py-3 shadow-xs">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-surface-alt">
                <Icon name="bird" size={16} />
              </span>
              <span className="font-display text-[16px] font-bold text-primary">
                {data.xp ?? 10}
              </span>
            </div>
          </div>

          {/* ── Bio, Gender/Age, Topics, University Card ── */}
          <div className="mt-3 rounded-[22px] border border-line bg-surface p-5 shadow-xs">
            {/* Gender & Age Header */}
            {(data.gender || ageNum) && (
              <div className="mb-4 flex items-center justify-around border-b border-line pb-3.5 text-[15px] font-semibold text-ink">
                {data.gender && (
                  <span className="flex items-center gap-1.5">
                    <span className="text-[#2596BE] dark:text-[#5AC8FA]">
                      {data.gender === 'Male' ? '♂' : data.gender === 'Female' ? '♀' : '✦'}
                    </span>
                    <span>{data.gender}</span>
                  </span>
                )}
                {ageNum && (
                  <span>
                    <strong className="font-display text-[17px]">{ageNum}</strong> years old
                  </span>
                )}
              </div>
            )}

            {/* Bio */}
            <p className="whitespace-pre-line text-[15px] leading-relaxed text-ink">
              {data.bio?.trim() || 'Looking forward to meeting cool people on campus!'}
            </p>

            {/* Topics of interest */}
            {data.interests.length > 0 && (
              <div className="mt-5">
                <p className="font-display text-[14px] font-bold text-muted">Topics of interest</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {data.interests.map((topic) => (
                    <span
                      key={topic}
                      className="rounded-full border border-line bg-surface-alt px-3.5 py-1.5 text-[13px] font-medium text-ink"
                    >
                      {topic}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* University (shown only for verified campus/graduate accounts, or own profile) */}
            {(data.schoolVerified || data.isOwnProfile) && data.accountType !== 'general' && (uni || data.university) && (
              <div className="mt-5">
                <p className="font-display text-[14px] font-bold text-muted">
                  {data.accountType === 'graduate' ? 'Alma mater' : 'University'}
                </p>
                <div className="mt-2.5 inline-flex items-center gap-2 rounded-full border border-line bg-surface-alt px-3.5 py-1.5 text-[13px] font-semibold text-ink">
                  <UniversityLogo university={uni ?? data.university} size={18} />
                  <span>{uni?.name || data.university}</span>
                  {!data.schoolVerified && data.isOwnProfile && (
                    <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold text-muted">
                      Unverified
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ── Achievements Card ── */}
          <div className="mt-3 rounded-[22px] border border-line bg-surface p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <p className="font-display text-[16px] font-bold text-ink">
                Achievements · <span className="text-muted">{(data.papersSent ?? 0) > 0 ? 2 : 1}</span>
              </p>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#F5C542]/40 bg-[#FFF4D6] dark:bg-[#F5C542]/15">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/rewards/flame.svg" alt="Campus Pioneer" className="h-9 w-9 object-contain" />
              </div>
              {(data.papersSent ?? 0) > 0 && (
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/25 bg-[#E5F4EC] dark:bg-primary/15">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/icons/paper.png" alt="First Paper Sent" className="h-8 w-8 object-contain" />
                </div>
              )}
            </div>
          </div>

          {/* ── Rewards / Gifts Received Card ── */}
          <div className="mt-3 rounded-[22px] border border-line bg-surface p-5 shadow-xs">
            <p className="font-display text-[16px] font-bold text-ink">Gifts received</p>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-alt/40 p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/rewards/flower.svg" alt="Flower" className="h-9 w-9 object-contain" />
                <span className="mt-1.5 text-[12px] font-semibold text-muted">Flower</span>
                <span className="mt-1 rounded-full bg-[#38AEE6] px-2.5 py-0.5 text-[11px] font-bold text-white dark:bg-primary dark:text-on-primary">
                  {Math.max(1, data.streak ?? 0)}
                </span>
              </div>
              <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-alt/40 p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/rewards/bird-seed.svg" alt="Bird Seed" className="h-9 w-9 object-contain" />
                <span className="mt-1.5 text-[12px] font-semibold text-muted">Bird Seed</span>
                <span className="mt-1 rounded-full bg-[#38AEE6] px-2.5 py-0.5 text-[11px] font-bold text-white dark:bg-primary dark:text-on-primary">
                  1
                </span>
              </div>
              <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-alt/40 p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/rewards/chest.svg" alt="Chest" className="h-9 w-9 object-contain" />
                <span className="mt-1.5 text-[12px] font-semibold text-muted">Chest</span>
                <span className="mt-1 rounded-full bg-[#38AEE6] px-2.5 py-0.5 text-[11px] font-bold text-white dark:bg-primary dark:text-on-primary">
                  {Math.floor((data.streak ?? 0) / 5)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
