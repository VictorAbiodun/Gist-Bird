'use client';

import { useEffect } from 'react';
import { ensureDeviceKeypair } from '@/lib/e2ee';
import { publishE2eePublicKey } from '@/app/actions/e2ee';

export function E2eeKeySync({ userId }: { userId?: string }) {
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    (async () => {
      try {
        const { publicKeyJwk, fingerprint } = await ensureDeviceKeypair(userId);
        if (cancelled) return;
        const ackKey = `gistbird_e2ee_pub_${userId}`;
        if (typeof localStorage !== 'undefined' && localStorage.getItem(ackKey) === fingerprint) {
          return;
        }
        const res = await publishE2eePublicKey(publicKeyJwk);
        if (res.ok && typeof localStorage !== 'undefined') {
          localStorage.setItem(ackKey, fingerprint);
        }
      } catch {
        // Non-blocking: will retry on next load
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  return null;
}
