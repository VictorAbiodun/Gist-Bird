'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from './ui';
import { Icon } from './Icon';
import { TUTORIAL_SEEN_KEY, notifyTutorialFinished } from '@/lib/permissions';

const STORAGE_KEY = TUTORIAL_SEEN_KEY;

interface Slide {
  title: string;
  body: string;
  image: string;
  tag: string;
}

const SLIDES: Slide[] = [
  {
    tag: '1 · Random Letters',
    title: 'Send a letter, let it fly.',
    body: 'Write anything real on paper and Chief Coo flies it to someone random across campus or anywhere on Gist Bird.',
    image: '/mascot/wave.jpg',
  },
  {
    tag: '2 · Match & Encrypt',
    title: 'They accept, you flock together.',
    body: 'When they open your paper and say hi, a private end-to-end encrypted chat opens. Send texts or voice notes — chats auto-clear every 48 hours.',
    image: '/mascot/cool.jpg',
  },
  {
    tag: '3 · Direct @username Chats',
    title: 'Already know someone? Wing it straight.',
    body: 'Jump to the Chats tab anytime to search friends by @username and text them right away. Spread your wings and happy chirping!',
    image: '/mascot/curious.jpg',
  },
];

export function WelcomeTutorialModal({
  openOverride,
  onCloseOverride,
}: {
  openOverride?: boolean;
  onCloseOverride?: () => void;
}) {
  const [autoOpen, setAutoOpen] = useState(false);
  const [step, setStep] = useState(0);

  const isOpen = openOverride !== undefined ? openOverride : autoOpen;

  useEffect(() => {
    if (openOverride !== undefined) return;
    try {
      if (localStorage.getItem(STORAGE_KEY) !== '1') {
        setAutoOpen(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, [openOverride]);

  const finish = () => {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // Ignore
    }
    setStep(0);
    if (onCloseOverride) {
      onCloseOverride();
    } else {
      setAutoOpen(false);
      notifyTutorialFinished();
    }
  };

  const current = SLIDES[step];
  const isLast = step === SLIDES.length - 1;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="How Gist Bird works"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 12 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="w-full max-w-[380px] overflow-hidden rounded-[26px] border border-line bg-surface p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-surface-alt px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
                {current.tag}
              </span>
              <button
                type="button"
                onClick={finish}
                className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold text-muted transition hover:bg-surface-alt hover:text-ink"
              >
                <span>Skip</span>
                <Icon name="close" size={14} />
              </button>
            </div>

            <div className="mt-4 flex flex-col items-center text-center">
              <div className="flex h-36 w-36 items-center justify-center overflow-hidden rounded-3xl border border-line bg-bg p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={current.image}
                  alt=""
                  className="h-full w-full object-contain"
                />
              </div>

              <h2 className="mt-4 font-display text-[22px] font-extrabold leading-tight text-ink">
                {current.title}
              </h2>
              <p className="mt-2 text-[14px] leading-relaxed text-muted">
                {current.body}
              </p>
            </div>

            {/* Dots */}
            <div className="mt-5 flex items-center justify-center gap-1.5">
              {SLIDES.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setStep(idx)}
                  aria-label={`Slide ${idx + 1}`}
                  className={`h-2 rounded-full transition-all duration-200 ${
                    idx === step ? 'w-6 bg-primary' : 'w-2 bg-line'
                  }`}
                />
              ))}
            </div>

            <div className="mt-5 flex items-center gap-2.5">
              {step > 0 && (
                <Button
                  variant="outline"
                  onClick={() => setStep((s) => Math.max(0, s - 1))}
                  className="flex-1"
                >
                  Back
                </Button>
              )}
              <Button
                onClick={() => {
                  if (isLast) finish();
                  else setStep((s) => Math.min(SLIDES.length - 1, s + 1));
                }}
                className="flex-1"
              >
                {isLast ? "Let's fly! 🐦" : 'Next'}
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
