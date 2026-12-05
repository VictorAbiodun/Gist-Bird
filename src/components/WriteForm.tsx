'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Button, Notice } from './ui';
import { Icon } from './Icon';
import { PROMPTS, MAX_PAPER, MIN_PAPER } from '@/lib/copy';
import { CONTACT_NOTICE, hasContactInfo } from '@/lib/contentFilter';
import { PICKABLE_SPOTS } from '@/lib/campus';
import { sendPaper } from '@/app/actions/papers';
import { trackEvent } from '@/lib/analytics';

export function WriteForm({
  initialBody = '',
  defaultOrigin,
  left,
  authorName = 'You',
}: {
  initialBody?: string;
  defaultOrigin: string;
  left: number;
  authorName?: string;
}) {
  const router = useRouter();
  const [body, setBody] = useState(initialBody);
  const [origin, setOrigin] = useState(defaultOrigin);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const [todayLabel, setTodayLabel] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTodayLabel(
      new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    );
  }, []);

  const autoResize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(224, Math.min(el.scrollHeight, 384))}px`;
  }, []);

  useEffect(() => {
    autoResize();
  }, [body, autoResize]);

  const len = body.trim().length;
  const blocked = useMemo(() => hasContactInfo(body), [body]);
  const ok = len >= MIN_PAPER && len <= MAX_PAPER && !blocked && left > 0;

  function send() {
    setError(undefined);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(15);
    }
    start(async () => {
      const r = await sendPaper({ body, origin });
      if (r.error) setError(r.error);
      else {
        trackEvent('paper_sent', { origin });
        router.push(`/flight/${r.id}`);
      }
    });
  }

  return (
    <div className="flex min-h-[calc(100dvh-76px)] flex-col gap-3.5 px-4 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      {/* Quick Prompt Inspiration Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
        {PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => {
              setBody((b) => (b ? b : p.replace('…', ' ')));
              textareaRef.current?.focus();
            }}
            className="shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-muted transition hover:border-primary/40 hover:text-ink active:scale-95"
          >
            {p}
          </button>
        ))}
      </div>

      {/* ── Bottled-Style Parchment Letter Sheet ── */}
      <div className="relative">
        {/* Stacked backing sheet for physical paper depth */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2 -bottom-1.5 top-2 -rotate-[1.2deg] rounded-[20px] border border-[#DFCEAA]/80 bg-[#F3E7CC] shadow-sm dark:border-[#3A3226] dark:bg-[#1C1914]"
        />

        <motion.div
          animate={pending ? { scale: 0.94, y: -14, opacity: 0.85 } : { scale: 1, y: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 320, damping: 26 }}
          className={`relative overflow-hidden rounded-[22px] border-[1.5px] bg-[#FBF4E2] shadow-[0_14px_34px_rgba(68,48,18,0.14),0_2px_6px_rgba(68,48,18,0.08)] transition-colors dark:bg-[#242019] ${
            blocked
              ? 'border-danger ring-2 ring-danger/25'
              : 'border-[#E2D2AC] dark:border-[#3E3629]'
          }`}
          style={{
            backgroundImage:
              'radial-gradient(circle at 15% 10%, rgba(255,255,255,0.45), transparent 55%), radial-gradient(circle at 85% 90%, rgba(198,162,98,0.12), transparent 50%)',
          }}
        >
          {/* Paper Top Header: Salutation + Airmail Bird Stamp */}
          <div className="flex items-start justify-between border-b border-[#E7D8B6]/80 px-5 pt-4 pb-3 dark:border-[#3A3226]">
            <div>
              <p className="font-display text-[17px] font-bold tracking-tight text-[#3A2B18] dark:text-[#F3E9D6]">
                Dear campus friend,
              </p>
              <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-widest text-[#8F764F] dark:text-[#A99678]">
                {todayLabel ? `${todayLabel} · Campus Air Mail` : 'Campus Air Mail'}
              </p>
            </div>

            {/* Decorative Postmark Stamp */}
            <div className="flex flex-col items-center justify-center rounded-xl border-[1.5px] border-dashed border-[#C7AA74] bg-[#F6EBD2]/70 px-2.5 py-1.5 dark:border-[#554935] dark:bg-[#2D271E]">
              <Icon name="bird" size={20} />
              <span className="mt-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#8C6D3F] dark:text-[#B9A381]">
                Chief Coo
              </span>
            </div>
          </div>

          {/* Ruled Lined Writing Surface */}
          <div className="relative px-5 pt-2 pb-3">
            <textarea
              ref={textareaRef}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={MAX_PAPER + 40}
              placeholder="Write something real on this paper…"
              aria-label="Your paper"
              aria-invalid={blocked}
              style={{
                minHeight: '224px',
                maxHeight: '384px',
                resize: 'none',
                lineHeight: '32px',
                backgroundImage:
                  'repeating-linear-gradient(to bottom, transparent 0px, transparent 31px, rgba(168, 137, 82, 0.24) 31px, rgba(168, 137, 82, 0.24) 32px)',
                backgroundAttachment: 'local',
              }}
              className="w-full overflow-y-auto bg-transparent text-[16px] text-[#2C2113] placeholder:text-[#9E8762] focus:outline-none dark:text-[#F4ECE0] dark:placeholder:text-[#84755D]"
            />
          </div>

          {/* Paper Footer: Signature, Spot Postmark & Counter */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E7D8B6]/80 bg-[#F5EAD0]/55 px-5 py-3 dark:border-[#3A3226] dark:bg-[#1E1A14]/70">
            <label className="flex min-w-0 items-center gap-1.5 text-[12px] font-bold text-[#6E5736] dark:text-[#B9A483]">
              <Icon name="pin" size={14} className="shrink-0 text-primary" />
              <span className="sr-only">Starting spot</span>
              <select
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                className="max-w-[170px] truncate rounded-full border border-[#D8C59E] bg-[#FFFDF7]/90 px-2.5 py-1 text-[12px] font-bold text-[#3A2B18] focus:border-primary focus:outline-none dark:border-[#493F2F] dark:bg-[#2A251C] dark:text-[#F2E9D8]"
              >
                {PICKABLE_SPOTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    From {s.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center gap-2.5 text-[12px]">
              <span className="font-display italic text-[#7B623E] dark:text-[#A99678]">
                — {authorName}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  len > MAX_PAPER
                    ? 'bg-danger/15 text-danger'
                    : len < MIN_PAPER
                    ? 'bg-[#E9DBBC]/80 text-[#7A623C] dark:bg-[#322B21] dark:text-[#A99678]'
                    : 'bg-primary/15 text-primary'
                }`}
              >
                {len < MIN_PAPER ? `${MIN_PAPER - len} more` : `${len}/${MAX_PAPER}`}
              </span>
            </div>
          </div>
        </motion.div>
      </div>

      <p className="text-center text-[11px] text-muted">
        You pick the starting spot. Gist Bird never uses your GPS.
      </p>

      {blocked && (
        <Notice tone="gentle" title={CONTACT_NOTICE.title}>
          {CONTACT_NOTICE.body}
        </Notice>
      )}
      {error && !blocked && (
        <Notice tone="err" title="Could not send">
          {error}
        </Notice>
      )}

      <div className="mt-auto space-y-3 pt-1">
        {left <= 0 && (
          <div className="flex flex-col items-center gap-3 rounded-[20px] border-[1.5px] border-line bg-surface p-5 text-center shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/mascot/curious.png" alt="" width={100} height={90} className="mx-auto h-24 w-auto object-contain" />
            <div>
              <p className="font-display text-[17px] font-bold text-ink">No papers left!</p>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">
                Claim your daily reward on the Home screen to earn more papers and keep sending.
              </p>
            </div>
            <Link
              href="/home"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-btn bg-primary px-5 text-body font-bold text-on-primary transition active:scale-95"
            >
              <Icon name="gift" size={18} />
              <span>Claim Daily Reward</span>
            </Link>
          </div>
        )}
        <Button className="w-full shadow-md" icon="sent" disabled={!ok || pending} onClick={send}>
          {pending ? 'Folding & sending…' : 'Fold & Send with Chief Coo'}
        </Button>
      </div>
    </div>
  );
}
