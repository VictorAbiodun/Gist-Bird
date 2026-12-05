'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Icon } from './Icon';

const DISMISS_KEY = 'gistbird_checklist_dismissed';

interface FirstRunChecklistProps {
  hasSentPaper: boolean;
  hasChat: boolean;
}

export function FirstRunChecklist({ hasSentPaper, hasChat }: FirstRunChecklistProps) {
  const [visible, setVisible] = useState(false);

  const allDone = hasSentPaper && hasChat;

  useEffect(() => {
    if (allDone) return;
    try {
      if (localStorage.getItem(DISMISS_KEY) !== '1') {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, [allDone]);

  if (!visible || allDone) return null;

  const completed = 1 + (hasSentPaper ? 1 : 0) + (hasChat ? 1 : 0);
  const pct = Math.round((completed / 3) * 100);

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <div className="rounded-card border-[1.5px] border-line bg-surface/95 p-3.5 shadow-md backdrop-blur-md">
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-[13.5px] font-bold text-ink">
          Quick start · {completed}/3
        </p>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss quick start"
          className="flex h-6 w-6 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-alt hover:text-ink"
        >
          <Icon name="close" size={14} />
        </button>
      </div>

      {/* Endowed progress bar (starts at 33%) */}
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-alt">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="mt-2.5 space-y-1.5 text-[12.5px]">
        <div className="flex items-center gap-2 text-muted">
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
            <Icon name="check" size={11} />
          </span>
          <span className="line-through">Profile created</span>
        </div>

        {hasSentPaper ? (
          <div className="flex items-center gap-2 text-muted">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
              <Icon name="check" size={11} />
            </span>
            <span className="line-through">Send your first random letter</span>
          </div>
        ) : (
          <Link
            href="/write"
            className="flex items-center justify-between gap-2 rounded-lg px-1 py-0.5 font-semibold text-ink transition-colors hover:bg-surface-alt"
          >
            <span className="flex items-center gap-2">
              <span className="h-4 w-4 shrink-0 rounded-full border-[1.5px] border-primary" />
              <span>Send your first random letter</span>
            </span>
            <Icon name="chev" size={14} className="text-primary" />
          </Link>
        )}

        {hasChat ? (
          <div className="flex items-center gap-2 text-muted">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
              <Icon name="check" size={11} />
            </span>
            <span className="line-through">Search a friend by @username</span>
          </div>
        ) : (
          <Link
            href="/chats"
            className="flex items-center justify-between gap-2 rounded-lg px-1 py-0.5 font-semibold text-ink transition-colors hover:bg-surface-alt"
          >
            <span className="flex items-center gap-2">
              <span className="h-4 w-4 shrink-0 rounded-full border-[1.5px] border-primary" />
              <span>Search a friend by @username</span>
            </span>
            <Icon name="chev" size={14} className="text-primary" />
          </Link>
        )}
      </div>
    </div>
  );
}
