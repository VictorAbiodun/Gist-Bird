'use client';

import { useEffect, useState } from 'react';

let onlineIds = new Set<string>();
const listeners = new Set<() => void>();

export function setOnlineUserIds(next: Set<string>) {
  onlineIds = next;
  listeners.forEach((fn) => fn());
}

export function useIsUserOnline(userId?: string): boolean {
  const [online, setOnline] = useState(() => (userId ? onlineIds.has(userId) : false));

  useEffect(() => {
    if (!userId) {
      setOnline(false);
      return;
    }
    const update = () => setOnline(onlineIds.has(userId));
    update();
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, [userId]);

  return online;
}

export function useOnlineUserIds(): Set<string> {
  const [ids, setIds] = useState<Set<string>>(() => new Set(onlineIds));

  useEffect(() => {
    const update = () => setIds(new Set(onlineIds));
    update();
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  return ids;
}
