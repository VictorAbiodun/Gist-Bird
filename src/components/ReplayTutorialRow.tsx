'use client';

import { useState } from 'react';
import { Icon } from './Icon';
import { WelcomeTutorialModal } from './WelcomeTutorialModal';

export function ReplayTutorialRow() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[56px] w-full items-center rounded-card border-[1.5px] border-line bg-surface p-3.5 text-left font-bold transition active:bg-surface-alt"
      >
        <span className="flex-1">Replay quick tour</span>
        <Icon name="chev" size={20} className="text-muted" />
      </button>
      <WelcomeTutorialModal
        openOverride={open}
        onCloseOverride={() => setOpen(false)}
      />
    </>
  );
}
