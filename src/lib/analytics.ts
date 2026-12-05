'use client';

import { track } from '@vercel/analytics';

export function trackEvent(
  name: string,
  props?: Record<string, string | number | boolean>
) {
  try {
    track(name, props);
  } catch {
    // Never block user actions if analytics is blocked/offline
  }
}
