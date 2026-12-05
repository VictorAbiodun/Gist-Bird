'use client';

export type PermissionKey = 'notifications' | 'microphone' | 'storage';
export type PermissionStateValue = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface PermissionsModalRequest {
  focus?: PermissionKey | 'all';
  reason?: string;
}

export const PERMISSIONS_SEEN_KEY = 'gistbird_permissions_setup_seen_v1';
export const TUTORIAL_SEEN_KEY = 'gistbird_tutorial_seen_v1';

export function openPermissionsModal(req?: PermissionsModalRequest) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<PermissionsModalRequest>('gistbird:open-permissions', {
      detail: req ?? { focus: 'all' },
    })
  );
}

export function notifyTutorialFinished() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('gistbird:tutorial-finished'));
}

export function notifyNotificationsGranted() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('gistbird:notifications-granted'));
}

export async function checkAllPermissions(): Promise<Record<PermissionKey, PermissionStateValue>> {
  const result: Record<PermissionKey, PermissionStateValue> = {
    notifications: 'unsupported',
    microphone: 'unsupported',
    storage: 'unsupported',
  };

  if (typeof window === 'undefined') return result;

  // 1. Notifications
  if ('Notification' in window) {
    const p = Notification.permission;
    result.notifications = p === 'default' ? 'prompt' : p;
  }

  // 2. Microphone
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  ) {
    result.microphone = 'prompt';
    try {
      if (typeof navigator.permissions?.query === 'function') {
        const status = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
          result.microphone = status.state;
        }
      }
    } catch {
      // Safari / some mobile browsers throw on permissions.query('microphone') — leave as 'prompt'
    }
  }

  // 3. Persistent Device Storage (protects E2EE keys)
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.persisted === 'function'
  ) {
    try {
      const persisted = await navigator.storage.persisted();
      result.storage = persisted ? 'granted' : 'prompt';
    } catch {
      result.storage = 'unsupported';
    }
  }

  return result;
}

export async function requestNotificationPermission(): Promise<PermissionStateValue> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const res = await Notification.requestPermission();
    if (res === 'granted') {
      notifyNotificationsGranted();
      return 'granted';
    }
    return res === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'denied';
  }
}

export async function requestMicrophonePermission(): Promise<PermissionStateValue> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.mediaDevices?.getUserMedia !== 'function'
  ) {
    return 'unsupported';
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Stop tracks immediately so OS/browser mic indicator turns off right away
    stream.getTracks().forEach((track) => track.stop());
    return 'granted';
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (
      name === 'NotFoundError' ||
      name === 'DevicesNotFoundError' ||
      name === 'NotSupportedError'
    ) {
      return 'unsupported';
    }
    return 'denied';
  }
}

export async function requestPersistentStorage(): Promise<PermissionStateValue> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.persist !== 'function') {
    return 'unsupported';
  }
  try {
    const granted = await navigator.storage.persist();
    return granted ? 'granted' : 'prompt';
  } catch {
    return 'unsupported';
  }
}

export function getBrowserUnblockSteps(): string {
  if (typeof navigator === 'undefined') {
    return 'Open your browser Site Settings and set Notifications & Microphone to Allow, then reload.';
  }
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return 'On iPhone: tap AA / Website Settings in Safari (or iOS Settings → Safari), set Microphone & Notifications to Allow, then reload.';
  }
  if (/Android/i.test(ua)) {
    return 'On Android: tap the lock/sliders icon in the address bar → Permissions → set Notifications & Microphone to Allow, then reload.';
  }
  return 'Click the lock/settings icon next to the URL bar, set Notifications & Microphone to Allow, then reload.';
}
