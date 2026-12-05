'use client';

export function VaoBadge({
  showTagline = false,
  className = '',
}: {
  showTagline?: boolean;
  className?: string;
}) {
  return (
    <div className={`inline-flex flex-col items-center gap-1 select-none ${className}`}>
      <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted">
        <span>Powered by</span>
        <svg
          width="38"
          height="14"
          viewBox="0 0 120 42"
          fill="none"
          aria-label="VAO"
          className="text-ink"
        >
          {/* V */}
          <path
            d="M4 6H15L26 31L37 6H48L31 38H21L4 6Z"
            fill="currentColor"
          />
          {/* A */}
          <path
            d="M45 38L62 6H71L88 38H77L66.5 16L56 38H45Z"
            fill="currentColor"
          />
          {/* Emerald Triangle inside A */}
          <polygon points="66.5,25 60,36 73,36" fill="#00D4A0" />
          {/* O */}
          <path
            d="M101 6C110.5 6 117 12.2 117 22C117 31.8 110.5 38 101 38C91.5 38 85 31.8 85 22C85 12.2 91.5 6 101 6ZM101 13.5C95.8 13.5 92.8 17 92.8 22C92.8 27 95.8 30.5 101 30.5C106.2 30.5 109.2 27 109.2 22C109.2 17 106.2 13.5 101 13.5Z"
            fill="currentColor"
          />
          {/* Emerald accent bar through right edge of O */}
          <rect x="103" y="19.5" width="16" height="5" rx="1" fill="#00D4A0" />
        </svg>
      </div>
      {showTagline && (
        <p className="text-[9px] font-semibold uppercase tracking-[0.22em] text-muted/75">
          Technology for a bigger tomorrow
        </p>
      )}
    </div>
  );
}
