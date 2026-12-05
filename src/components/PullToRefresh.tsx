'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export function PullToRefresh({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);

  const trackingRef = useRef(false);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const pullDistanceRef = useRef(0);

  const DEADZONE = 20;
  const THRESHOLD = 68;

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (refreshing || e.touches.length !== 1) return;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      if (scrollTop > 0) {
        trackingRef.current = false;
        return;
      }
      startXRef.current = e.touches[0].clientX;
      startYRef.current = e.touches[0].clientY;
      pullDistanceRef.current = 0;
      trackingRef.current = true;
    },
    [refreshing]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!trackingRef.current || refreshing || e.touches.length !== 1) return;

      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const dx = e.touches[0].clientX - startXRef.current;
      const dy = e.touches[0].clientY - startYRef.current;

      // Immediately bail out on normal downward scroll or horizontal gesture
      if (scrollTop > 0 || dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
        trackingRef.current = false;
        if (pullDistanceRef.current !== 0) {
          pullDistanceRef.current = 0;
          setPullDistance(0);
        }
        return;
      }

      if (dy < DEADZONE) return;

      const next = Math.min((dy - DEADZONE) * 0.45, 90);
      pullDistanceRef.current = next;
      setPullDistance(next);
    },
    [refreshing]
  );

  const handleTouchEnd = useCallback(() => {
    if (!trackingRef.current) return;
    trackingRef.current = false;

    if (pullDistanceRef.current >= THRESHOLD && !refreshing) {
      setRefreshing(true);
      pullDistanceRef.current = 48;
      setPullDistance(48);
      router.refresh();
      setTimeout(() => {
        setRefreshing(false);
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }, 900);
    } else if (pullDistanceRef.current !== 0) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  }, [refreshing, router]);

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      className="relative"
    >
      {/* Floating Material-style Refresh Spinner (never drags/transforms the page itself) */}
      {(pullDistance > 0 || refreshing) && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-0 z-50 -translate-x-1/2"
          style={{
            transform: `translate(-50%, ${Math.max(12, pullDistance)}px)`,
            opacity: Math.min(1, pullDistance / 36),
          }}
        >
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface shadow-md ${
              refreshing ? 'animate-spin' : ''
            }`}
          >
            <svg
              className="h-4 w-4 text-primary"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="M4 12a8 8 0 0 1 14.93-4M20 12a8 8 0 0 1-14.93 4" />
            </svg>
          </div>
        </div>
      )}
      {children}
    </div>
  );
}
