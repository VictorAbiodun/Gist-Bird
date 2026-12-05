'use client';

import { Icon } from './Icon';
import { openPermissionsModal } from '@/lib/permissions';

export function PermissionsSettingsRow() {
  return (
    <button
      type="button"
      onClick={() => openPermissionsModal({ focus: 'all' })}
      className="flex min-h-[56px] w-full items-center rounded-card border-[1.5px] border-line bg-surface p-3.5 text-left font-bold transition active:bg-surface-alt"
    >
      <span className="flex-1">App permissions</span>
      <Icon name="chev" size={20} className="text-muted" />
    </button>
  );
}
