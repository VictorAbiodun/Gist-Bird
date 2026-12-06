'use client';

import { useEffect } from 'react';
import {
  ensureDeviceKeypair,
  getLocalDeviceKeyRecord,
  saveDeviceKeypair,
} from '@/lib/e2ee';
import {
  fetchUserE2eeKeypair,
  publishE2eePublicKey,
  syncUserE2eeKeypair,
} from '@/app/actions/e2ee';

export function E2eeKeySync({ userId }: { userId?: string }) {
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    (async () => {
      try {
        const ackKey = `gistbird_e2ee_pub_${userId}`;
        // 1. Check whether this account already has a canonical keypair synced across devices
        const remote = await fetchUserE2eeKeypair();
        if (cancelled) return;

        if (remote) {
          const parsedPrivate = JSON.parse(remote.privateKeyJwk) as JsonWebKey;
          const local = await getLocalDeviceKeyRecord(userId);
          if (!local || local.fingerprint !== remote.fingerprint) {
            await saveDeviceKeypair(userId, {
              publicKeyJwk: remote.publicKeyJwk,
              privateJwk: parsedPrivate,
              fingerprint: remote.fingerprint,
            });
          }
          if (typeof localStorage === 'undefined' || localStorage.getItem(ackKey) !== remote.fingerprint) {
            const pubRes = await publishE2eePublicKey(remote.publicKeyJwk);
            if (pubRes.ok && typeof localStorage !== 'undefined') {
              localStorage.setItem(ackKey, remote.fingerprint);
            }
          }
          window.dispatchEvent(new Event('gistbird:e2ee-ready'));
          return;
        }

        // 2. First time on this account: ensure a local keypair and persist it as canonical
        await ensureDeviceKeypair(userId);
        const localRecord = await getLocalDeviceKeyRecord(userId);
        if (cancelled || !localRecord) return;

        const synced = await syncUserE2eeKeypair({
          publicKeyJwk: localRecord.publicKeyJwk,
          privateKeyJwk: JSON.stringify(localRecord.privateJwk),
          fingerprint: localRecord.fingerprint,
        });
        if (cancelled) return;

        if (synced.ok && synced.keypair) {
          if (synced.keypair.fingerprint !== localRecord.fingerprint) {
            const parsedPriv = JSON.parse(synced.keypair.privateKeyJwk) as JsonWebKey;
            await saveDeviceKeypair(userId, {
              publicKeyJwk: synced.keypair.publicKeyJwk,
              privateJwk: parsedPriv,
              fingerprint: synced.keypair.fingerprint,
            });
          }
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ackKey, synced.keypair.fingerprint);
          }
        } else {
          const pubRes = await publishE2eePublicKey(localRecord.publicKeyJwk);
          if (pubRes.ok && typeof localStorage !== 'undefined') {
            localStorage.setItem(ackKey, localRecord.fingerprint);
          }
        }
        window.dispatchEvent(new Event('gistbird:e2ee-ready'));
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
