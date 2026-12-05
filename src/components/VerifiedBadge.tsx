import React from 'react';
import type { AccountType } from '@/lib/types';

interface VerifiedBadgeProps {
  accountType?: AccountType;
  verified?: boolean;
  size?: number;
  showLabel?: boolean;
}

export function VerifiedBadge({
  accountType = 'student',
  verified = false,
  size = 15,
  showLabel = false,
}: VerifiedBadgeProps) {
  if (!verified || accountType === 'general') return null;

  const isGraduate = accountType === 'graduate';
  const fill = isGraduate ? '#1D8BF8' : '#0A7D3E';
  const label = isGraduate ? 'Verified Graduate' : 'Verified Student';

  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-label={label}
      className="inline-block shrink-0"
    >
      <path
        d="M12 2L14.8 4.1L18.3 3.9L19.4 7.2L22 9.6L20.8 12.9L22 16.2L19.4 18.6L18.3 21.9L14.8 21.7L12 23.8L9.2 21.7L5.7 21.9L4.6 18.6L2 16.2L3.2 12.9L2 9.6L4.6 7.2L5.7 3.9L9.2 4.1L12 2Z"
        fill={fill}
      />
      <path
        d="M8.5 12.5L10.8 14.8L15.8 9.8"
        stroke="#FFFFFF"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  if (!showLabel) {
    return <span title={label} className="inline-flex items-center">{svg}</span>;
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
        isGraduate
          ? 'bg-[#1D8BF8]/12 text-[#1D8BF8]'
          : 'bg-primary/12 text-primary'
      }`}
    >
      {svg}
      <span>{label}</span>
    </span>
  );
}
