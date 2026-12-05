'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from './ui';
import { Icon, type IconName } from './Icon';
import {
  PERMISSIONS_SEEN_KEY,
  TUTORIAL_SEEN_KEY,
  checkAllPermissions,
  getBrowserUnblockSteps,
  requestMicrophonePermission,
  requestNotificationPermission,
  requestPersistentStorage,
  type PermissionKey,
  type PermissionStateValue,
  type PermissionsModalRequest,
} from '@/lib/permissions';

interface PermissionItemConfig {
  key: PermissionKey;
  title: string;
  description: string;
  icon: IconName;
}

const ITEMS: PermissionItemConfig[] = [
  {
    key: 'notifications',
    title: 'Notifications',
    description: 'Get alerts when a letter lands or someone texts you.',
    icon: 'bell',
  },
  {
    key: 'microphone',
    title: 'Microphone',
    description: 'Record and send encrypted voice notes in chat.',
    icon: 'mic',
  },
  {
    key: 'storage',
    title: 'Device Storage',
    description: 'Keep your on-device E2E encryption keys safe.',
    icon: 'lock',
  },
];

export function PermissionsModalHost({ userId }: { userId?: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState<PermissionKey | 'all'>('all');
  const [reason, setReason] = useState<string | undefined>();
  const [busyKey, setBusyKey] = useState<PermissionKey | 'all' | null>(null);
  const [statuses, setStatuses] = useState<Record<PermissionKey, PermissionStateValue>>({
    notifications: 'prompt',
    microphone: 'prompt',
    storage: 'prompt',
  });

  const refreshStatuses = useCallback(async () => {
    const next = await checkAllPermissions();
    setStatuses(next);
    return next;
  }, []);

  const openWithRequest = useCallback(
    async (req?: PermissionsModalRequest) => {
      setFocus(req?.focus ?? 'all');
      setReason(req?.reason);
      await refreshStatuses();
      setOpen(true);
    },
    [refreshStatuses]
  );

  // Listen for on-demand requests (permission errors or Settings) on any route
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<PermissionsModalRequest>).detail;
      openWithRequest(detail);
    };
    window.addEventListener('gistbird:open-permissions', handler);
    return () => window.removeEventListener('gistbird:open-permissions', handler);
  }, [openWithRequest]);

  // Auto-open once for new users after the quick tour finishes (or on /home if tour already done)
  useEffect(() => {
    if (!userId || pathname !== '/home') return;
    try {
      if (localStorage.getItem(PERMISSIONS_SEEN_KEY) === '1') return;
    } catch {
      return;
    }

    const maybeAutoOpen = async () => {
      const curr = await refreshStatuses();
      const needsCore =
        curr.notifications === 'prompt' || curr.microphone === 'prompt';
      if (needsCore) {
        setFocus('all');
        setReason(undefined);
        setOpen(true);
      } else {
        try {
          localStorage.setItem(PERMISSIONS_SEEN_KEY, '1');
        } catch {
          // ignore
        }
      }
    };

    let tutorialDone = false;
    try {
      tutorialDone = localStorage.getItem(TUTORIAL_SEEN_KEY) === '1';
    } catch {
      tutorialDone = true;
    }

    if (tutorialDone) {
      const timer = setTimeout(() => {
        maybeAutoOpen();
      }, 450);
      return () => clearTimeout(timer);
    }

    const onTourEnd = () => {
      setTimeout(() => {
        maybeAutoOpen();
      }, 250);
    };
    window.addEventListener('gistbird:tutorial-finished', onTourEnd, { once: true });
    return () => window.removeEventListener('gistbird:tutorial-finished', onTourEnd);
  }, [userId, pathname, refreshStatuses]);

  const markSeenAndClose = () => {
    try {
      localStorage.setItem(PERMISSIONS_SEEN_KEY, '1');
    } catch {
      // ignore
    }
    setOpen(false);
    setReason(undefined);
    setFocus('all');
  };

  const requestOne = async (key: PermissionKey) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      let nextState: PermissionStateValue = 'prompt';
      if (key === 'notifications') {
        nextState = await requestNotificationPermission();
      } else if (key === 'microphone') {
        nextState = await requestMicrophonePermission();
      } else {
        nextState = await requestPersistentStorage();
      }
      setStatuses((prev) => ({ ...prev, [key]: nextState }));
    } finally {
      setBusyKey(null);
    }
  };

  const allowAllPending = async () => {
    if (busyKey) return;
    setBusyKey('all');
    try {
      const next = { ...statuses };

      if (next.notifications === 'prompt') {
        next.notifications = await requestNotificationPermission();
        setStatuses({ ...next });
      }
      if (next.microphone === 'prompt') {
        next.microphone = await requestMicrophonePermission();
        setStatuses({ ...next });
      }
      if (next.storage === 'prompt') {
        next.storage = await requestPersistentStorage();
        setStatuses({ ...next });
      }

      const stillPrompt =
        next.notifications === 'prompt' ||
        next.microphone === 'prompt';
      const anyDenied =
        next.notifications === 'denied' ||
        next.microphone === 'denied';

      if (!stillPrompt && !anyDenied) {
        try {
          localStorage.setItem(PERMISSIONS_SEEN_KEY, '1');
        } catch {
          // ignore
        }
        setTimeout(() => {
          setOpen(false);
          setReason(undefined);
        }, 350);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const anyDenied =
    statuses.notifications === 'denied' ||
    statuses.microphone === 'denied';
  const anyPrompt =
    statuses.notifications === 'prompt' ||
    statuses.microphone === 'prompt' ||
    statuses.storage === 'prompt';
  const coreReady =
    (statuses.notifications === 'granted' || statuses.notifications === 'unsupported') &&
    (statuses.microphone === 'granted' || statuses.microphone === 'unsupported');

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="App permissions"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={markSeenAndClose}
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] rounded-t-[26px] border-t border-line bg-surface p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-[26px] sm:border"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                  <Icon name="shield" size={22} />
                </span>
                <div>
                  <h2 className="font-display text-[19px] font-extrabold leading-tight text-ink">
                    {reason ? 'Permission needed' : 'Allow app permissions'}
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    {reason ?? 'So letters, message alerts, and voice notes work smoothly.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={markSeenAndClose}
                aria-label="Close permissions"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-surface-alt hover:text-ink"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            {/* Permission rows */}
            <div className="mt-4 space-y-2.5">
              {ITEMS.map((item) => {
                const st = statuses[item.key];
                const isFocused = focus === item.key;
                const isBusy = busyKey === item.key || busyKey === 'all';
                return (
                  <div
                    key={item.key}
                    className={`flex items-center gap-3 rounded-card border-[1.5px] p-3.5 transition ${
                      isFocused
                        ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                        : 'border-line bg-bg/60'
                    }`}
                  >
                    <span
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
                        st === 'granted'
                          ? 'bg-primary/15 text-primary'
                          : st === 'denied'
                          ? 'bg-danger/15 text-danger'
                          : 'bg-surface text-ink border border-line/70'
                      }`}
                    >
                      <Icon name={item.icon} size={19} />
                    </span>

                    <div className="min-w-0 flex-1">
                      <p className="font-display text-[14.5px] font-bold text-ink">
                        {item.title}
                      </p>
                      <p className="text-[12px] leading-snug text-muted">
                        {item.description}
                      </p>
                    </div>

                    {st === 'granted' ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-bold text-primary">
                        <Icon name="check" size={12} />
                        <span>Allowed</span>
                      </span>
                    ) : st === 'denied' ? (
                      <span className="shrink-0 rounded-full bg-danger/15 px-2.5 py-1 text-[11px] font-bold text-danger">
                        Blocked
                      </span>
                    ) : st === 'unsupported' ? (
                      <span className="shrink-0 rounded-full bg-surface-alt px-2.5 py-1 text-[11px] font-semibold text-muted">
                        N/A
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => requestOne(item.key)}
                        className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-[11.5px] font-bold text-on-primary shadow-2xs transition active:scale-95 disabled:opacity-50"
                      >
                        {isBusy ? '…' : 'Allow'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Blocked recovery instructions */}
            {anyDenied && (
              <div className="mt-3.5 rounded-card border border-danger/30 bg-danger/10 p-3.5 text-left">
                <p className="text-[12.5px] font-bold text-danger">
                  Blocked by browser or phone settings
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-ink">
                  {getBrowserUnblockSteps()}
                </p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-bold text-ink shadow-2xs transition active:scale-95"
                >
                  <Icon name="refresh" size={13} />
                  <span>Reload after allowing</span>
                </button>
              </div>
            )}

            {/* Primary & Secondary CTAs */}
            <div className="mt-5 flex flex-col gap-2">
              {anyPrompt ? (
                <Button
                  onClick={allowAllPending}
                  disabled={Boolean(busyKey)}
                  className="w-full"
                >
                  {busyKey === 'all' ? 'Requesting…' : 'Allow all permissions'}
                </Button>
              ) : (
                <Button onClick={markSeenAndClose} className="w-full">
                  {coreReady ? 'All set — Done' : 'Done'}
                </Button>
              )}

              {anyPrompt && (
                <button
                  type="button"
                  onClick={markSeenAndClose}
                  className="py-2 text-center text-[13px] font-semibold text-muted transition hover:text-ink"
                >
                  Not now
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
