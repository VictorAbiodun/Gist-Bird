'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import confetti from 'canvas-confetti';
import { REWARD_DAYS, type DailyRewardItem, type RewardIconType, type RewardStatus } from '@/lib/rewards';
import { claimDailyReward } from '@/app/actions/rewards';
import { Icon } from './Icon';

function RewardArtwork({ type, size = 'md' }: { type: RewardIconType; size?: 'sm' | 'md' | 'lg' }) {
  const cls =
    size === 'lg'
      ? 'h-12 w-12 object-contain drop-shadow-sm'
      : size === 'sm'
      ? 'h-6 w-6 object-contain'
      : 'h-8 w-8 object-contain drop-shadow-xs';

  switch (type) {
    case 'paper':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/paper.png" alt="Paper" className={cls} />
      );
    case 'papers_bundle':
      return (
        <div className={`relative flex items-center justify-center ${size === 'lg' ? 'h-12 w-12' : 'h-8 w-8'}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/paper.png" alt="" className="absolute -left-0.5 top-0 h-3/5 w-3/5 -rotate-12 object-contain" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/paper.png" alt="" className="absolute -right-0.5 top-0.5 h-3/5 w-3/5 rotate-12 object-contain" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/paper.png" alt="Papers" className="relative z-10 mt-1.5 h-3/4 w-3/4 object-contain drop-shadow-xs" />
        </div>
      );
    case 'whistle':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/rewards/whistle.svg" alt="Whistle" className={cls} />
      );
    case 'mug':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/rewards/mug.svg" alt="Mug" className={cls} />
      );
    case 'coin':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/rewards/coin.svg" alt="Coin" className={cls} />
      );
    case 'coins_stack':
      return (
        <div className={`relative flex items-center justify-center ${size === 'lg' ? 'h-12 w-12' : 'h-8 w-8'}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/rewards/coin.svg" alt="" className="absolute -left-0.5 bottom-0.5 h-3/5 w-3/5 object-contain" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/rewards/coin.svg" alt="" className="absolute -right-0.5 bottom-0.5 h-3/5 w-3/5 object-contain" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/rewards/coin.svg" alt="Coins" className="relative z-10 mb-1.5 h-3/4 w-3/4 object-contain drop-shadow-xs" />
        </div>
      );
    case 'chest':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/rewards/chest.svg" alt="Treasure Chest" className={cls} />
      );
    case 'flower':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/rewards/flower.svg" alt="Flower" className={cls} />
      );
    case 'bird_seed':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/rewards/bird-seed.svg" alt="Bird Seed" className={cls} />
      );
    case 'gold':
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/icons/rewards/gold-bar.svg" alt="Gold Bar" className={cls} />
      );
  }
}

interface DailyRewardModalProps {
  open: boolean;
  onClose: () => void;
  status: RewardStatus;
  onClaimed?: (papersLeft: number, coins: number, newStreak: number) => void;
}

const CHAPTERS = [
  { id: 0, label: 'Days 1–5', start: 0, end: 5 },
  { id: 1, label: 'Days 6–10', start: 5, end: 10 },
  { id: 2, label: 'Days 11–15', start: 10, end: 15 },
  { id: 3, label: 'Days 16–20', start: 15, end: 20 },
];

function getTimeUntilLagosMidnight(): string {
  const now = new Date();
  const lagosStr = now.toLocaleString('en-US', { timeZone: 'Africa/Lagos', hour12: false });
  const parts = lagosStr.split(', ')[1]?.split(':') ?? [];
  const h = Number(parts[0] ?? 0);
  const m = Number(parts[1] ?? 0);
  const minsLeft = Math.max(1, 24 * 60 - (h * 60 + m));
  const hrs = Math.floor(minsLeft / 60);
  const mins = minsLeft % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function DailyRewardModal({ open, onClose, status, onClaimed }: DailyRewardModalProps) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const [claimedReward, setClaimedReward] = useState<DailyRewardItem | null>(null);
  const [localStatus, setLocalStatus] = useState<RewardStatus>(status);
  const [inspectedDay, setInspectedDay] = useState<DailyRewardItem | null>(null);
  const [resetCountdown, setResetCountdown] = useState<string>('');

  const defaultChapter = Math.min(3, Math.floor((Math.max(1, localStatus.currentDay) - 1) / 5));
  const [chapterIdx, setChapterIdx] = useState(defaultChapter);

  useEffect(() => {
    setLocalStatus(status);
    setChapterIdx(Math.min(3, Math.floor((Math.max(1, status.currentDay) - 1) / 5)));
  }, [status]);

  useEffect(() => {
    if (!open) return;
    setResetCountdown(getTimeUntilLagosMidnight());
    const id = setInterval(() => setResetCountdown(getTimeUntilLagosMidnight()), 60_000);
    return () => clearInterval(id);
  }, [open]);

  const todayItem = useMemo(
    () => REWARD_DAYS[Math.max(0, Math.min(REWARD_DAYS.length - 1, localStatus.currentDay - 1))],
    [localStatus.currentDay]
  );

  const nextMilestoneDay = Math.ceil(localStatus.currentDay / 5) * 5;
  const daysToChest = localStatus.canClaimToday
    ? nextMilestoneDay - localStatus.currentDay
    : Math.max(0, nextMilestoneDay - localStatus.currentDay);
  const chapterProgress = ((localStatus.currentDay - 1) % 5) + (localStatus.canClaimToday ? 0 : 1);

  const displayStreak = localStatus.canClaimToday
    ? localStatus.streak
    : Math.max(1, localStatus.streak);

  const activeChapter = CHAPTERS[chapterIdx] ?? CHAPTERS[0];
  const chapterDays = REWARD_DAYS.slice(activeChapter.start, activeChapter.end);

  const handleClaim = () => {
    if (!localStatus.canClaimToday || pending) return;
    setError(undefined);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError("You're offline. Connect to the internet to claim your reward.");
      return;
    }

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(18);
    }

    const prevStatus = localStatus;
    const updatedStreak = localStatus.streak + 1;
    const dayIndex = ((updatedStreak - 1) % 20) + 1;
    const optimisticReward = REWARD_DAYS[dayIndex - 1];
    const nextPapers = localStatus.papersLeft + optimisticReward.papers;
    const nextCoins = localStatus.coins + optimisticReward.coins;

    setClaimedReward(optimisticReward);
    setLocalStatus((prev) => ({
      ...prev,
      canClaimToday: false,
      streak: updatedStreak,
      todayClaimedDay: optimisticReward.day,
      currentDay: optimisticReward.day,
      papersLeft: nextPapers,
      coins: nextCoins,
    }));
    onClaimed?.(nextPapers, nextCoins, updatedStreak);

    try {
      confetti({
        particleCount: 60,
        spread: 70,
        origin: { y: 0.7 },
        colors: ['#0A7D3E', '#2ECC71', '#FFD23F', '#FF6B57'],
      });
    } catch {
      // ignore confetti errors
    }

    start(async () => {
      try {
        const res = await claimDailyReward();
        if (res.error) {
          setLocalStatus(prevStatus);
          setClaimedReward(null);
          onClaimed?.(prevStatus.papersLeft, prevStatus.coins, prevStatus.streak);
          setError(res.error);
          return;
        }
        router.refresh();
      } catch {
        setLocalStatus(prevStatus);
        setClaimedReward(null);
        onClaimed?.(prevStatus.papersLeft, prevStatus.coins, prevStatus.streak);
        setError('Could not claim reward. Check your connection.');
      }
    });
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Daily Rewards"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ y: '100%', opacity: 0.6 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0.6 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className="relative w-full max-w-[440px] overflow-hidden rounded-t-[28px] sm:rounded-[28px] border border-line bg-surface pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag Handle Pill */}
            <div className="flex justify-center pt-2.5 pb-1">
              <div className="h-1 w-10 rounded-full bg-line" />
            </div>

            {/* ── Top Header: Streak + Balances + Close ── */}
            <div className="flex items-center justify-between gap-2 px-5 pt-1 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-lemon/20 border border-lemon/40">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/icons/rewards/flame.svg" alt="" className="h-7 w-7 object-contain" />
                </div>
                <div>
                  <div className="flex items-baseline gap-1.5">
                    <h2 className="font-display text-[20px] font-extrabold leading-tight text-ink">
                      {displayStreak} {displayStreak === 1 ? 'Day' : 'Days'}
                    </h2>
                    <span className="text-[12px] font-bold text-primary">Streak</span>
                  </div>
                  <p className="text-[12px] text-muted">
                    {daysToChest === 0
                      ? 'Chest milestone today!'
                      : `${daysToChest} ${daysToChest === 1 ? 'day' : 'days'} until Chest`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-1 text-[12px] font-bold text-ink">
                  <Icon name="paper" size={14} />
                  <span>{localStatus.papersLeft}</span>
                </div>
                <div className="flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-1 text-[12px] font-bold text-ink">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/icons/rewards/coin.svg" alt="" className="h-3.5 w-3.5 object-contain" />
                  <span>{localStatus.coins}</span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close daily rewards"
                  className="ml-0.5 flex h-8 w-8 items-center justify-center rounded-full border border-line bg-bg text-muted hover:text-ink transition active:scale-90"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            </div>

            <div className="space-y-4 px-5">
              {/* ── Hero Today's Reward Card ── */}
              <motion.div
                animate={claimedReward ? { scale: [1, 1.03, 1] } : undefined}
                transition={{ duration: 0.35 }}
                className={`relative overflow-hidden rounded-[22px] border p-4 ${
                  localStatus.canClaimToday
                    ? 'border-primary/40 bg-gradient-to-br from-primary/12 via-surface-alt to-lemon/15'
                    : 'border-line bg-surface-alt/50'
                }`}
              >
                <div className="flex items-center gap-4">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-line/80 bg-surface shadow-sm">
                    <RewardArtwork type={todayItem.icon} size="lg" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                          localStatus.canClaimToday
                            ? 'bg-primary text-on-primary'
                            : 'bg-line text-muted'
                        }`}
                      >
                        {localStatus.canClaimToday ? `Day ${todayItem.day} · Ready` : `Day ${todayItem.day} · Claimed`}
                      </span>
                    </div>
                    <p className="mt-1 font-display text-[17px] font-bold text-ink">
                      {todayItem.title}
                    </p>
                    <p className="mt-0.5 text-[12px] text-muted">
                      {localStatus.canClaimToday
                        ? 'Tap below to add this to your balance'
                        : resetCountdown
                        ? `Next reward unlocks in ${resetCountdown}`
                        : 'Come back tomorrow to keep your streak'}
                    </p>
                  </div>
                </div>

                {/* 5-Day Chest Milestone Progress Bar */}
                <div className="mt-3.5">
                  <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-muted">
                    <span>Chest Progress</span>
                    <span className="text-primary">{chapterProgress} / 5 days</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface/80 border border-line/50">
                    <motion.div
                      initial={false}
                      animate={{ width: `${(chapterProgress / 5) * 100}%` }}
                      transition={{ type: 'spring', stiffness: 260, damping: 28 }}
                      className="h-full rounded-full bg-primary"
                    />
                  </div>
                </div>
              </motion.div>

              {/* ── Chapter Switcher (Weeks 1-4) ── */}
              <div>
                <div className="mb-2.5 flex items-center gap-1 rounded-full bg-bg p-1 border border-line/70">
                  {CHAPTERS.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setChapterIdx(ch.id);
                        setInspectedDay(null);
                      }}
                      className={`flex-1 rounded-full py-1 text-[11px] font-bold transition ${
                        chapterIdx === ch.id
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {ch.label}
                    </button>
                  ))}
                </div>

                {/* ── 5-Day Row ── */}
                <div className="grid grid-cols-5 gap-2">
                  {chapterDays.map((item) => {
                    const isCurrent = item.day === localStatus.currentDay;
                    const isClaimed = localStatus.canClaimToday
                      ? item.day < localStatus.currentDay
                      : item.day <= localStatus.currentDay;
                    const isMilestone = item.day % 5 === 0;
                    const isSelected = inspectedDay?.day === item.day;

                    return (
                      <button
                        key={item.day}
                        type="button"
                        onClick={() => setInspectedDay(isSelected ? null : item)}
                        className={`relative flex flex-col items-center justify-between rounded-2xl border p-2 pt-2.5 text-center transition active:scale-95 ${
                          isCurrent && localStatus.canClaimToday
                            ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-xs'
                            : isClaimed
                            ? 'border-primary/25 bg-surface-alt/70 opacity-80'
                            : isMilestone
                            ? 'border-lemon/70 bg-lemon/10'
                            : 'border-line bg-bg/70'
                        } ${isSelected ? 'ring-2 ring-ink/30' : ''}`}
                      >
                        <span
                          className={`text-[10px] font-extrabold ${
                            isCurrent && localStatus.canClaimToday
                              ? 'text-primary'
                              : isMilestone
                              ? 'text-ink'
                              : 'text-muted'
                          }`}
                        >
                          D{item.day}
                        </span>

                        {isClaimed && (
                          <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-on-primary shadow-xs">
                            <Icon name="check" size={10} />
                          </span>
                        )}

                        <div className="my-1.5 flex items-center justify-center">
                          <RewardArtwork type={item.icon} size="sm" />
                        </div>

                        <span className="text-[10.5px] font-extrabold text-ink">
                          {item.displayQty}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Optional Day Inspector Pill */}
                <AnimatePresence>
                  {inspectedDay && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      className="mt-2 rounded-xl border border-line bg-bg px-3 py-1.5 text-center text-[12px] font-semibold text-ink"
                    >
                      Day {inspectedDay.day}: <span className="text-primary">{inspectedDay.title}</span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {claimedReward && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="rounded-2xl bg-primary/12 px-3 py-2 text-center text-[13px] font-bold text-primary"
                >
                  Added {claimedReward.title} to your stash!
                </motion.div>
              )}

              {error && (
                <div className="rounded-2xl bg-danger/15 px-3 py-2 text-center text-[12px] font-semibold text-danger">
                  {error}
                </div>
              )}

              {/* ── Primary Action CTA ── */}
              <div>
                {localStatus.canClaimToday ? (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={handleClaim}
                    className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-btn bg-primary font-display text-[16px] font-bold text-on-primary shadow-md transition active:scale-[0.97] disabled:opacity-60"
                  >
                    <Icon name="gift" size={18} />
                    <span>{pending ? 'Claiming…' : `Claim Day ${todayItem.day} Reward`}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[48px] w-full rounded-btn border border-line bg-surface-alt font-display text-[15px] font-bold text-ink transition active:scale-[0.97]"
                  >
                    Done
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
