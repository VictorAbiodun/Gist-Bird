'use client';
import { useEffect } from 'react';
import { markNotificationsRead } from '@/app/actions/notifications';

export function MarkRead({ any }: { any: boolean }) {
  useEffect(() => {
    if (!any) return;
    markNotificationsRead()
      .then(() => {
        window.dispatchEvent(new Event('gistbird:unread-sync'));
      })
      .catch(() => {});
  }, [any]);
  return null;
}
