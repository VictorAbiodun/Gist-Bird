'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { Avatar, Notice, LinkButton } from './ui';
import { STARTERS, CONTACT_UNLOCK_MESSAGES } from '@/lib/copy';
import { CONTACT_NOTICE, hasContactInfo } from '@/lib/contentFilter';
import {
  sendMessage,
  markChatRead,
  toggleMessageReaction,
  leaveChat,
  deleteMessageForMe,
  deleteMessageForEveryone,
  editChatMessage,
  toggleStarMessage,
  togglePinMessage,
  clearChatForMe,
  toggleMuteChat,
  loadOlderMessages,
} from '@/app/actions/chat';
import { Icon } from './Icon';
import { VerifiedBadge } from './VerifiedBadge';
import { VoiceNoteBubble } from './VoiceNoteBubble';
import { useIsUserOnline } from '@/lib/presenceStore';
import BirdTypingAnimation from './BirdTypingAnimation';
import { formatMessageTime, formatDateDivider } from '@/lib/date';
import { CHAT_EMOJIS, getEmoji } from '@/lib/emojis';
import { enqueueMessage, getQueuedMessages, removeQueuedMessage } from '@/lib/offlineQueue';
import { playSendSound, playReceiveSound, isSoundMuted, setSoundMuted } from '@/lib/sounds';
import { uploadVoiceNote } from '@/app/actions/voiceNotes';
import { fetchPeerE2eePublicKey } from '@/app/actions/e2ee';
import { openPermissionsModal } from '@/lib/permissions';
import {
  decryptText,
  deriveChatKey,
  encodeVoicePayload,
  encryptBytes,
  encryptText,
  ensureDeviceKeypair,
  formatVoiceDuration,
  isE2eePayload,
  parseVoicePayload,
} from '@/lib/e2ee';
import { ProfilePreviewModal, type ProfilePreviewData } from './ProfilePreviewModal';
import {
  DeleteMessageModal,
  EditMessageModal,
  ForwardShareModal,
  MessageInfoModal,
  StarredMessagesDrawer,
  ClearChatModal,
} from './ChatModals';
import type { AccountType, Message, Scarf, MessageReactionsMap, MessageRepliesMap, ChatMessageMeta, ChatRow } from '@/lib/types';

interface ChatThreadProps {
  chatId: string;
  me: string;
  otherId?: string;
  initial: Message[];
  otherStarter: string | null;
  otherName: string;
  otherUserTag?: string | null;
  otherAccountType?: AccountType;
  otherSchoolVerified?: boolean;
  otherE2eePublicKey?: string | null;
  otherScarf?: Scarf;
  otherAvatar?: string | null;
  paperBody: string | null;
  blocked?: boolean;
  initialOtherLastReadAt?: string | null;
  initialOtherLastSeenAt?: string | null;
  initialReactions?: MessageReactionsMap;
  initialReplies?: MessageRepliesMap;
  initialMeta?: ChatMessageMeta;
  forwardTargets?: ChatRow[];
  otherProfilePreview?: ProfilePreviewData | null;
}

function formatLastSeen(iso: string): string {
  const raw = new Date(iso);
  if (Number.isNaN(raw.getTime())) return 'Tap to view profile';
  const now = new Date();
  const d = raw.getTime() > now.getTime() ? now : raw;
  const diffMs = now.getTime() - d.getTime();
  if (diffMs < 60_000) return 'last seen just now';

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((today.getTime() - day.getTime()) / 86400000);
  const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();

  if (diffDays === 0) return `last seen today at ${timeStr}`;
  if (diffDays === 1) return `last seen yesterday at ${timeStr}`;
  return `last seen ${d.toLocaleDateString('en-GB')}`;
}

const OWN_MSGS_STORAGE_PREFIX = 'gistbird_own_msgs_';

function loadOwnMessageCache(chatId: string): Record<number, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(`${OWN_MSGS_STORAGE_PREFIX}${chatId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const id = Number(k);
      if (Number.isFinite(id) && id > 0 && typeof v === 'string') {
        out[id] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveOwnMessageCache(chatId: string, messageId: number, plaintext: string) {
  if (typeof window === 'undefined' || messageId <= 0) return;
  try {
    const key = `${OWN_MSGS_STORAGE_PREFIX}${chatId}`;
    const existing = loadOwnMessageCache(chatId);
    existing[messageId] = plaintext;
    const entries = Object.entries(existing)
      .map(([k, v]) => [Number(k), v] as [number, string])
      .sort((a, b) => a[0] - b[0])
      .slice(-100);
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

export function ChatThread({
  chatId,
  me,
  otherId,
  initial,
  otherStarter,
  otherName,
  otherUserTag = null,
  otherAccountType,
  otherSchoolVerified = false,
  otherE2eePublicKey = null,
  otherScarf,
  otherAvatar,
  paperBody,
  blocked: isBlocked = false,
  initialOtherLastReadAt = null,
  initialOtherLastSeenAt = null,
  initialReactions = {},
  initialReplies = {},
  initialMeta,
  forwardTargets = [],
  otherProfilePreview = null,
}: ChatThreadProps) {
  const router = useRouter();
  const [messages, setMessages] = useState<Message[]>(initial);
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [showPaper, setShowPaper] = useState(false);
  const [viewport, setViewport] = useState<{ height: number; top: number } | null>(null);
  const [otherTyping, setOtherTyping] = useState(false);
  const [otherLastReadAt, setOtherLastReadAt] = useState<string | null>(initialOtherLastReadAt);
  const [otherLastSeenAt, setOtherLastSeenAt] = useState<string | null>(
    initialOtherLastSeenAt ?? initialOtherLastReadAt
  );
  const isOtherOnline = useIsUserOnline(otherId);
  const prevOnlineRef = useRef(isOtherOnline);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (prevOnlineRef.current && !isOtherOnline) {
      setOtherLastSeenAt(new Date().toISOString());
    }
    prevOnlineRef.current = isOtherOnline;
  }, [isOtherOnline]);
  const [reactions, setReactions] = useState<MessageReactionsMap>(initialReactions);
  const [activeReactionMenuMsgId, setActiveReactionMenuMsgId] = useState<number | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [soundMuted, setSoundMutedState] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [chatEnded, setChatEnded] = useState(false);
  const [showFriendProfile, setShowFriendProfile] = useState(false);
  const [replyMap, setReplyMap] = useState<MessageRepliesMap>(initialReplies);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [focusedThreadRootId, setFocusedThreadRootId] = useState<number | null>(null);
  const [deletedForMe, setDeletedForMe] = useState<number[]>(initialMeta?.deletedForMeIds ?? []);
  const [deletedForAll, setDeletedForAll] = useState<number[]>(initialMeta?.deletedForAllIds ?? []);
  const [editedIds, setEditedIds] = useState<number[]>(initialMeta?.editedIds ?? []);
  const [starredIds, setStarredIds] = useState<number[]>(initialMeta?.starredIds ?? []);
  const [pinnedMessageId, setPinnedMessageId] = useState<number | null>(initialMeta?.pinnedMessageId ?? null);
  const [clearedAt, setClearedAt] = useState<string | null>(initialMeta?.clearedAt ?? null);
  const [isMuted, setIsMuted] = useState<boolean>(initialMeta?.isMuted ?? false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [showStarredDrawer, setShowStarredDrawer] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);
  const [deleteModalMsg, setDeleteModalMsg] = useState<Message | null>(null);
  const [editModalMsg, setEditModalMsg] = useState<Message | null>(null);
  const [forwardModalMsg, setForwardModalMsg] = useState<Message | null>(null);
  const [infoModalMsg, setInfoModalMsg] = useState<Message | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [showScrollFab, setShowScrollFab] = useState(false);
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(initial.length >= 250);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pendingClearAt, setPendingClearAt] = useState<string | null>(null);
  const tempIdRef = useRef(-1);

  // E2EE key state & decrypted plaintext cache
  const [peerPubKey, setPeerPubKey] = useState<string | null>(otherE2eePublicKey ?? null);
  const [peerKeyChecked, setPeerKeyChecked] = useState<boolean>(Boolean(otherE2eePublicKey));
  const [e2eeVersion, setE2eeVersion] = useState(0);
  const [chatKey, setChatKey] = useState<CryptoKey | null>(null);
  const chatKeyRef = useRef<CryptoKey | null>(null);
  const senderFpRef = useRef<string>('00000000');
  const peerRefreshAttemptedRef = useRef(false);
  const [decryptedMap, setDecryptedMap] = useState<Record<number, string>>({});
  const decryptedMapRef = useRef<Record<number, string>>({});
  decryptedMapRef.current = decryptedMap;
  const [decryptionFailedIds, setDecryptionFailedIds] = useState<Record<number, true>>({});

  // Sync peer public key prop updates
  useEffect(() => {
    if (otherE2eePublicKey) {
      setPeerPubKey(otherE2eePublicKey);
      setPeerKeyChecked(true);
    }
  }, [otherE2eePublicKey]);

  // Hydrate locally cached own sent message plaintexts for instant fallback display
  useEffect(() => {
    const cached = loadOwnMessageCache(chatId);
    if (Object.keys(cached).length > 0) {
      setDecryptedMap((prev) => ({ ...cached, ...prev }));
    }
  }, [chatId]);

  // Re-derive key whenever E2eeKeySync restores the user's canonical keypair
  useEffect(() => {
    const onE2eeReady = () => {
      peerRefreshAttemptedRef.current = false;
      setE2eeVersion((v) => v + 1);
    };
    window.addEventListener('gistbird:e2ee-ready', onE2eeReady);
    return () => window.removeEventListener('gistbird:e2ee-ready', onE2eeReady);
  }, []);

  // Fetch peer's public key if it wasn't present on initial render
  useEffect(() => {
    if (peerPubKey || !otherId) return;
    let cancelled = false;
    fetchPeerE2eePublicKey(otherId)
      .then((key) => {
        if (cancelled) return;
        if (key) setPeerPubKey(key);
        setPeerKeyChecked(true);
      })
      .catch(() => {
        if (!cancelled) setPeerKeyChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [peerPubKey, otherId]);

  // Initialize E2EE shared AES-256-GCM key when peer's public key is available
  useEffect(() => {
    if (!peerPubKey) return;
    let cancelled = false;

    (async () => {
      try {
        const kp = await ensureDeviceKeypair(me);
        const derived = await deriveChatKey(kp.privateKey, peerPubKey, chatId);
        if (cancelled) return;
        chatKeyRef.current = derived;
        senderFpRef.current = kp.fingerprint;
        setDecryptionFailedIds({});
        setChatKey(derived);
      } catch {
        // Ignore if Web Crypto unavailable or peer key malformed
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [me, peerPubKey, chatId, e2eeVersion]);

  // Decrypt E2EE messages cleanly as messages arrive or key becomes ready
  useEffect(() => {
    if (!chatKey) return;
    let cancelled = false;

    const toDecrypt = messages.filter(
      (m) =>
        isE2eePayload(m.body) &&
        decryptedMap[m.id] === undefined &&
        !decryptionFailedIds[m.id]
    );
    if (toDecrypt.length === 0) return;

    (async () => {
      const updates: Record<number, string> = {};
      const failed: number[] = [];
      await Promise.all(
        toDecrypt.map(async (m) => {
          const res = await decryptText(chatKey, m.body);
          if (res.ok) {
            updates[m.id] = res.plaintext;
          } else {
            failed.push(m.id);
          }
        })
      );
      if (cancelled) return;

      if (Object.keys(updates).length > 0) {
        setDecryptedMap((prev) => ({ ...prev, ...updates }));
      }

      if (failed.length > 0) {
        // Before showing an error, check once if the peer updated/synced their public key
        if (otherId && !peerRefreshAttemptedRef.current) {
          peerRefreshAttemptedRef.current = true;
          try {
            const freshKey = await fetchPeerE2eePublicKey(otherId);
            if (!cancelled && freshKey && freshKey !== peerPubKey) {
              setPeerPubKey(freshKey);
              return;
            }
          } catch {
            // ignore network error and fall through to failed state
          }
        }
        if (!cancelled) {
          setDecryptionFailedIds((prev) => {
            const next = { ...prev };
            for (const id of failed) next[id] = true;
            return next;
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [messages, chatKey, decryptedMap, decryptionFailedIds, otherId, peerPubKey]);

  const getDisplayBody = useCallback(
    (msg: Message): string => {
      if (decryptedMap[msg.id] !== undefined) return decryptedMap[msg.id];
      if (isE2eePayload(msg.body)) {
        if (decryptionFailedIds[msg.id] || (peerKeyChecked && !peerPubKey)) {
          return '🔒 Encrypted on another device';
        }
        return 'Decrypting…';
      }
      return msg.body;
    },
    [decryptedMap, decryptionFailedIds, peerKeyChecked, peerPubKey]
  );

  const getPreviewLabel = useCallback(
    (msg: Message): string => {
      const body = getDisplayBody(msg);
      const voice = parseVoicePayload(body);
      if (voice) {
        return `🎤 Voice note (${formatVoiceDuration(voice.durationSec)})`;
      }
      return body;
    },
    [getDisplayBody]
  );

  // Voice Note recording state
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recLevels, setRecLevels] = useState<number[]>(() => Array(18).fill(0.25));
  const [uploadingVoice, setUploadingVoice] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recPeaksRef = useRef<number[]>([]);
  const recStartedAtRef = useRef<number>(0);
  const recCancelledRef = useRef<boolean>(false);
  const recAudioCtxRef = useRef<AudioContext | null>(null);

  const bottom = useRef<HTMLDivElement>(null);
  const isAtBottomRef = useRef(true);
  const clearUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasDraggingRef = useRef(false);
  const initialIdsRef = useRef<Set<number>>(new Set(initial.map((m) => m.id)));
  const clientKeysRef = useRef<Map<number, string>>(new Map());
  const getMessageKey = (id: number) => {
    let k = clientKeysRef.current.get(id);
    if (!k) {
      k = `msg-${id}`;
      clientKeysRef.current.set(id, k);
    }
    return k;
  };
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>['channel']> | null>(null);
  const lastTypingSentRef = useRef(0);
  const stopTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearOtherTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Synchronize height & top offset with window.visualViewport without fighting native mobile keyboards
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    let rafId = 0;
    const syncViewport = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const h = Math.round(vv.height);
        const t = Math.max(0, Math.round(vv.offsetTop));
        if (h > 120) {
          setViewport((prev) =>
            prev && prev.height === h && prev.top === t ? prev : { height: h, top: t }
          );
        }
      });
    };

    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);

    return () => {
      cancelAnimationFrame(rafId);
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, []);

  const scrollMessagesToBottom = useCallback((smooth = false) => {
    const el = messagesContainerRef.current;
    if (!el) return;
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const flushOfflineQueue = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const queued = getQueuedMessages(chatId);
    if (queued.length === 0) return;

    setIsSyncingQueue(true);
    for (const item of queued) {
      try {
        const r = await sendMessage({ chatId, body: item.body, replyToId: item.replyToId });
        if (!r.error) {
          removeQueuedMessage(item.tempId);
          if (item.replyToId && r.messageId) {
            const msgId = r.messageId;
            const rId = item.replyToId;
            setReplyMap((prev) => ({ ...prev, [msgId]: rId }));
            channelRef.current
              ?.send({ type: 'broadcast', event: 'reply_link', payload: { messageId: msgId, replyToId: rId } })
              .catch(() => { });
          }
          playSendSound();
        }
      } catch {
        // Stop flushing if network drops again
        break;
      }
    }

    try {
      const { data } = await createClient()
        .from('messages')
        .select('*')
        .eq('chat_id', chatId)
        .order('id', { ascending: false })
        .limit(250);
      const remaining = getQueuedMessages(chatId).map((q) => ({
        id: q.tempId,
        chat_id: q.chatId,
        sender_id: me,
        body: q.body,
        created_at: q.createdAt,
      }));
      if (data) {
        const serverMsgs = (data as Message[]).slice().reverse();
        const serverIds = new Set(serverMsgs.map((m) => m.id));
        const remIds = new Set(remaining.map((r) => r.id));
        setMessages((prev) => {
          const inFlight = prev.filter(
            (m) => m.id < 0 && !remIds.has(m.id) && !serverIds.has(m.id)
          );
          return [...serverMsgs, ...remaining, ...inFlight];
        });
      }
    } catch {
      // ignore
    } finally {
      setIsSyncingQueue(false);
    }
  }, [chatId, me]);

  // Initialize sound preference, queued offline messages, and online/offline listeners
  useEffect(() => {
    setSoundMutedState(isSoundMuted());
    setIsOffline(typeof navigator !== 'undefined' ? !navigator.onLine : false);

    const queued = getQueuedMessages(chatId);
    if (queued.length > 0) {
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const toAdd = queued
          .filter((q) => !existingIds.has(q.tempId))
          .map((q) => ({
            id: q.tempId,
            chat_id: q.chatId,
            sender_id: me,
            body: q.body,
            created_at: q.createdAt,
          }));
        return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
      });
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        flushOfflineQueue();
      }
    }

    const handleOnline = () => {
      setIsOffline(false);
      flushOfflineQueue();
    };
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [chatId, me, flushOfflineQueue]);

  // Real-time message subscription + live typing broadcast & read receipts
  useEffect(() => {
    const supabase = createClient();

    const dispatchRead = () => {
      markChatRead(chatId)
        .then(() => {
          window.dispatchEvent(new Event('gistbird:unread-sync'));
        })
        .catch(() => { });
      ch.send({
        type: 'broadcast',
        event: 'read_receipt',
        payload: { readerId: me, readAt: new Date().toISOString() },
      }).catch(() => { });
    };

    const syncLatestMessages = async () => {
      try {
        const cutoffIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
        const { data } = await supabase
          .from('messages')
          .select('*')
          .eq('chat_id', chatId)
          .gte('created_at', cutoffIso)
          .order('id', { ascending: false })
          .limit(250);
        if (!data) return;
        const fresh = (data as Message[]).slice().reverse();
        const freshIds = new Set(fresh.map((m) => m.id));
        const freshMineBodies = new Set(fresh.filter((m) => m.sender_id === me).map((m) => m.body));
        setMessages((prev) => {
          const inFlight = prev.filter(
            (m) => m.id < 0 && !freshIds.has(m.id) && !freshMineBodies.has(m.body)
          );
          return [...fresh, ...inFlight];
        });
      } catch {
        // ignore transient network errors
      }
    };

    const ch = supabase
      .channel(`chat:${chatId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` },
        (p) => {
          const msg = p.new as Message;
          if (msg.sender_id !== me) {
            setOtherTyping(false);
            playReceiveSound();
            dispatchRead();
          }
          setMessages((prev) => {
            if (prev.some((x) => x.id === msg.id)) return prev;
            // Replace matching optimistic message in-place so it never doubles
            if (msg.sender_id === me) {
              const optIdx = prev.findIndex(
                (x) => x.id < 0 && x.sender_id === me && x.body === msg.body
              );
              if (optIdx !== -1) {
                const oldId = prev[optIdx].id;
                const stableKey = clientKeysRef.current.get(oldId) ?? `msg-${oldId}`;
                clientKeysRef.current.set(msg.id, stableKey);
                initialIdsRef.current.add(msg.id);
                const oldPlain = decryptedMapRef.current[oldId];
                if (oldPlain !== undefined) {
                  saveOwnMessageCache(chatId, msg.id, oldPlain);
                  setDecryptedMap((dm) => ({ ...dm, [msg.id]: oldPlain }));
                }
                setReplyMap((rm) => {
                  if (!rm[oldId]) return rm;
                  const next = { ...rm, [msg.id]: rm[oldId] };
                  delete next[oldId];
                  return next;
                });
                const next = [...prev];
                next[optIdx] = msg;
                return next;
              }
            }
            return [...prev, msg];
          });
        }
      )
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!payload || payload.userId === me) return;
        const active = Boolean(payload.isTyping);
        setOtherTyping(active);
        if (clearOtherTypingTimerRef.current) clearTimeout(clearOtherTypingTimerRef.current);
        if (active) {
          clearOtherTypingTimerRef.current = setTimeout(() => setOtherTyping(false), 3500);
        }
      })
      .on('broadcast', { event: 'read_receipt' }, ({ payload }) => {
        if (!payload || payload.readerId === me || !payload.readAt) return;
        setOtherLastReadAt(payload.readAt);
      })
      .on('broadcast', { event: 'chat_ended' }, ({ payload }) => {
        if (!payload || payload.byUserId === me) return;
        setChatEnded(true);
      })
      .on('broadcast', { event: 'reply_link' }, ({ payload }) => {
        if (!payload || !payload.messageId || !payload.replyToId) return;
        setReplyMap((prev) => ({
          ...prev,
          [Number(payload.messageId)]: Number(payload.replyToId),
        }));
      })
      .on('broadcast', { event: 'msg_deleted_all' }, ({ payload }) => {
        const msgId = Number(payload?.messageId);
        if (msgId > 0) {
          setDeletedForAll((prev) => (prev.includes(msgId) ? prev : [...prev, msgId]));
        }
      })
      .on('broadcast', { event: 'msg_edited' }, ({ payload }) => {
        const msgId = Number(payload?.messageId);
        const newBody = typeof payload?.newBody === 'string' ? payload.newBody : '';
        if (msgId > 0 && newBody) {
          setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, body: newBody } : m)));
          setDecryptedMap((prev) => {
            if (prev[msgId] === undefined) return prev;
            const next = { ...prev };
            delete next[msgId];
            return next;
          });
          setDecryptionFailedIds((prev) => {
            if (!prev[msgId]) return prev;
            const next = { ...prev };
            delete next[msgId];
            return next;
          });
          setEditedIds((prev) => (prev.includes(msgId) ? prev : [...prev, msgId]));
        }
      })
      .on('broadcast', { event: 'chat_pinned' }, ({ payload }) => {
        setPinnedMessageId(payload?.pinnedMessageId ? Number(payload.pinnedMessageId) : null);
      })
      .on('broadcast', { event: 'reaction_broadcast' }, ({ payload }) => {
        if (!payload || !payload.messageId || !payload.emoji || !payload.userId) return;
        const { messageId, emoji, userId, action } = payload;
        setReactions((prev) => {
          const list = (prev[messageId] ? [...prev[messageId]] : []).map((r) => ({
            ...r,
            users: [...r.users],
          }));

          if (action === 'remove') {
            const idx = list.findIndex((r) => r.emoji === emoji);
            if (idx >= 0) {
              list[idx].users = list[idx].users.filter((u) => u !== userId);
              if (list[idx].users.length === 0) list.splice(idx, 1);
            }
          } else {
            for (const r of list) {
              r.users = r.users.filter((u) => u !== userId);
            }
            const target = list.find((r) => r.emoji === emoji);
            if (target) {
              if (!target.users.includes(userId)) target.users.push(userId);
            } else {
              list.push({ emoji, users: [userId] });
            }
          }
          return { ...prev, [messageId]: list.filter((r) => r.users.length > 0) };
        });
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          dispatchRead();
          void syncLatestMessages();
        }
      });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncLatestMessages();
        dispatchRead();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    channelRef.current = ch;

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      channelRef.current = null;
      if (clearOtherTypingTimerRef.current) clearTimeout(clearOtherTypingTimerRef.current);
      if (stopTypingTimerRef.current) clearTimeout(stopTypingTimerRef.current);
      supabase.removeChannel(ch);
    };
  }, [chatId, me]);

  // Track whether bottom of stream is visible for scroll-to-bottom FAB & smart auto-scroll
  useEffect(() => {
    const el = bottom.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        isAtBottomRef.current = entry.isIntersecting;
        setShowScrollFab(!entry.isIntersecting);
        if (entry.isIntersecting) setHasNewBelow(false);
      },
      { threshold: 0.1 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Auto-scroll to bottom only when already near bottom; otherwise badge the FAB
  useEffect(() => {
    if (isAtBottomRef.current) {
      scrollMessagesToBottom(false);
    } else if (messages.length > 0) {
      setHasNewBelow(true);
    }
  }, [messages.length, otherTyping, scrollMessagesToBottom]);

  const broadcastTyping = (isTyping: boolean) => {
    const ch = channelRef.current;
    if (!ch) return;
    ch.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: me, isTyping },
    }).catch(() => { });
  };

  const handleReactionSelect = (messageId: number, emojiKey: string) => {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(10);
    }
    setActiveReactionMenuMsgId(null);

    setReactions((prev) => {
      const list = (prev[messageId] ? [...prev[messageId]] : []).map((r) => ({
        ...r,
        users: [...r.users],
      }));
      const alreadyReactedWithThis = list.some(
        (r) => r.emoji === emojiKey && r.users.includes(me)
      );

      let action: 'add' | 'remove' = 'add';
      if (alreadyReactedWithThis) {
        action = 'remove';
        const idx = list.findIndex((r) => r.emoji === emojiKey);
        if (idx >= 0) {
          list[idx].users = list[idx].users.filter((u) => u !== me);
          if (list[idx].users.length === 0) list.splice(idx, 1);
        }
      } else {
        action = 'add';
        for (const r of list) {
          r.users = r.users.filter((u) => u !== me);
        }
        const target = list.find((r) => r.emoji === emojiKey);
        if (target) {
          if (!target.users.includes(me)) target.users.push(me);
        } else {
          list.push({ emoji: emojiKey, users: [me] });
        }
      }

      channelRef.current
        ?.send({
          type: 'broadcast',
          event: 'reaction_broadcast',
          payload: { messageId, emoji: emojiKey, userId: me, action },
        })
        .catch(() => { });

      toggleMessageReaction({ chatId, messageId, emoji: emojiKey }).catch(() => { });

      return { ...prev, [messageId]: list.filter((r) => r.users.length > 0) };
    });
  };

  const handleTextChange = (val: string) => {
    setText(val);
    const el = inputRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    }
    const now = Date.now();
    if (val.trim().length > 0) {
      if (now - lastTypingSentRef.current > 1100) {
        lastTypingSentRef.current = now;
        broadcastTyping(true);
      }
      if (stopTypingTimerRef.current) clearTimeout(stopTypingTimerRef.current);
      stopTypingTimerRef.current = setTimeout(() => {
        broadcastTyping(false);
      }, 2200);
    } else {
      broadcastTyping(false);
    }
  };

  const locked = messages.length < CONTACT_UNLOCK_MESSAGES;
  const hasContact = useMemo(() => locked && hasContactInfo(text), [locked, text]);
  const starters = otherStarter ? [otherStarter, ...STARTERS] : STARTERS;

  const messagesById = useMemo(() => {
    const map = new Map<number, Message>();
    for (const msg of messages) map.set(msg.id, msg);
    return map;
  }, [messages]);

  const repliesByParent = useMemo(() => {
    const map = new Map<number, Message[]>();
    for (const msg of messages) {
      const parentId = replyMap[msg.id];
      if (!parentId) continue;
      const list = map.get(parentId) ?? [];
      list.push(msg);
      map.set(parentId, list);
    }
    return map;
  }, [messages, replyMap]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2400);
  }, []);

  const visibleMessages = useMemo(() => {
    const delSet = new Set(deletedForMe);
    const clearTime = clearedAt ? new Date(clearedAt).getTime() : 0;
    return messages.filter((m) => {
      if (delSet.has(m.id)) return false;
      // Never hide in-flight/optimistic messages due to client/server clock skew on clearedAt
      if (m.id > 0 && clearTime && new Date(m.created_at).getTime() <= clearTime) return false;
      return true;
    });
  }, [messages, deletedForMe, clearedAt]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const delAllSet = new Set(deletedForAll);
    return visibleMessages
      .filter((m) => !delAllSet.has(m.id) && getPreviewLabel(m).toLowerCase().includes(q))
      .map((m) => m.id);
  }, [visibleMessages, searchQuery, deletedForAll, getPreviewLabel]);

  const starredMessages = useMemo(() => {
    const sSet = new Set(starredIds);
    const delAllSet = new Set(deletedForAll);
    return visibleMessages
      .filter((m) => sSet.has(m.id) && !delAllSet.has(m.id))
      .map((m) => ({ ...m, body: getPreviewLabel(m) }));
  }, [visibleMessages, starredIds, deletedForAll, getPreviewLabel]);

  const scrollToMessage = useCallback((msgId: number) => {
    const el = messageRefs.current[msgId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  const startReply = (msg: Message) => {
    if (msg.id < 0 || deletedForAll.includes(msg.id)) return;
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(10);
    }
    setActiveReactionMenuMsgId(null);
    setReplyingTo(msg);
    setTimeout(() => inputRef.current?.focus(), 40);
  };

  const handleCopyMessage = async (msg: Message) => {
    setActiveReactionMenuMsgId(null);
    try {
      await navigator.clipboard.writeText(getPreviewLabel(msg));
      showToast('Copied to clipboard');
    } catch {
      showToast('Could not copy');
    }
  };

  const handleToggleStar = async (msg: Message) => {
    setActiveReactionMenuMsgId(null);
    const wasStarred = starredIds.includes(msg.id);
    setStarredIds((prev) =>
      wasStarred ? prev.filter((id) => id !== msg.id) : [...prev, msg.id]
    );
    showToast(wasStarred ? 'Removed from Starred' : 'Message starred');
    await toggleStarMessage(chatId, msg.id).catch(() => { });
  };

  const handleTogglePin = async (msg: Message) => {
    setActiveReactionMenuMsgId(null);
    const nextPin = pinnedMessageId === msg.id ? null : msg.id;
    setPinnedMessageId(nextPin);
    channelRef.current
      ?.send({
        type: 'broadcast',
        event: 'chat_pinned',
        payload: { pinnedMessageId: nextPin },
      })
      .catch(() => { });
    showToast(nextPin ? 'Message pinned' : 'Message unpinned');
    await togglePinMessage(chatId, nextPin).catch(() => { });
  };

  const handleDeleteForMe = async (msg: Message) => {
    setDeleteModalMsg(null);
    setDeletedForMe((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id]));
    showToast('Deleted for you');
    await deleteMessageForMe(chatId, msg.id).catch(() => { });
  };

  const handleDeleteForEveryone = async (msg: Message) => {
    setDeleteModalMsg(null);
    setDeletedForAll((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id]));
    if (pinnedMessageId === msg.id) setPinnedMessageId(null);
    channelRef.current
      ?.send({
        type: 'broadcast',
        event: 'msg_deleted_all',
        payload: { messageId: msg.id },
      })
      .catch(() => { });
    showToast('Deleted for everyone');
    await deleteMessageForEveryone(chatId, msg.id).catch(() => { });
  };

  const handleSaveEdit = async (msg: Message, newBody: string) => {
    if (locked && hasContactInfo(newBody)) {
      setError('Chat first before sharing contact info.');
      setEditModalMsg(null);
      return;
    }
    const wireBody = chatKeyRef.current
      ? await encryptText(chatKeyRef.current, newBody, senderFpRef.current)
      : newBody;
    const res = await editChatMessage({ chatId, messageId: msg.id, body: wireBody });
    if (res.error) {
      setError(res.error);
      setEditModalMsg(null);
      return;
    }
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, body: wireBody } : m)));
    if (chatKeyRef.current) {
      saveOwnMessageCache(chatId, msg.id, newBody);
      setDecryptedMap((prev) => ({ ...prev, [msg.id]: newBody }));
    }
    setEditedIds((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id]));
    setEditModalMsg(null);
    channelRef.current
      ?.send({
        type: 'broadcast',
        event: 'msg_edited',
        payload: { messageId: msg.id, newBody: wireBody },
      })
      .catch(() => { });
    showToast('Message edited');
  };

  const handleForwardToChat = async (target: ChatRow, msg: Message) => {
    const plain = getDisplayBody(msg);
    if (parseVoicePayload(plain)) {
      setForwardModalMsg(null);
      showToast('Voice notes cannot be forwarded to another chat');
      return;
    }
    let forwardWire = plain;
    if (target.other_e2ee_public_key) {
      try {
        const kp = await ensureDeviceKeypair(me);
        const targetKey = await deriveChatKey(kp.privateKey, target.other_e2ee_public_key, target.id);
        forwardWire = await encryptText(targetKey, plain, kp.fingerprint);
      } catch {
        // Fallback if target key invalid
      }
    }
    const r = await sendMessage({ chatId: target.id, body: forwardWire });
    setForwardModalMsg(null);
    if (r.error) {
      showToast(r.error);
    } else {
      showToast(`Forwarded to ${target.other_name}`);
    }
  };

  const handleShareExternal = async (msg: Message) => {
    setForwardModalMsg(null);
    const preview = getPreviewLabel(msg);
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ text: preview });
        return;
      } catch {
        // User cancelled or share failed; fallback to copy
      }
    }
    await handleCopyMessage(msg);
  };

  const handleClearChat = async () => {
    setShowClearModal(false);
    const prevClearedAt = clearedAt;
    const tempClearedAt = new Date().toISOString();
    setClearedAt(tempClearedAt);
    setPinnedMessageId(null);
    setPendingClearAt(prevClearedAt ?? '__none__');
    setToastMsg(null);

    if (clearUndoTimerRef.current) clearTimeout(clearUndoTimerRef.current);
    clearUndoTimerRef.current = setTimeout(async () => {
      const res = await clearChatForMe(chatId);
      setPendingClearAt(null);
      if (!res.clearedAt) {
        setClearedAt(prevClearedAt);
        showToast('Could not clear chat');
      }
    }, 5000);
  };

  const handleUndoClear = () => {
    if (clearUndoTimerRef.current) {
      clearTimeout(clearUndoTimerRef.current);
      clearUndoTimerRef.current = null;
    }
    setClearedAt(pendingClearAt === '__none__' ? null : pendingClearAt);
    setPendingClearAt(null);
    showToast('Clear cancelled');
  };

  const handleToggleMuteChat = async () => {
    setShowHeaderMenu(false);
    const next = !isMuted;
    setIsMuted(next);
    showToast(next ? 'Chat notifications muted' : 'Chat notifications unmuted');
    await toggleMuteChat(chatId).catch(() => { });
  };

  async function send(body = text, options?: { skipContactCheck?: boolean }) {
    const trimmed = body.trim();
    if (!trimmed || chatEnded) return;
    if (!options?.skipContactCheck && locked && hasContactInfo(trimmed)) return;
    setError(undefined);

    tempIdRef.current -= 1;
    const tempId = tempIdRef.current;
    const createdAt = new Date().toISOString();
    const replyToId = replyingTo && replyingTo.id > 0 ? replyingTo.id : undefined;

    let wireBody = trimmed;
    if (chatKeyRef.current) {
      try {
        wireBody = await encryptText(chatKeyRef.current, trimmed, senderFpRef.current);
      } catch {
        wireBody = trimmed;
      }
    }

    const optimisticMsg: Message = {
      id: tempId,
      chat_id: chatId,
      sender_id: me,
      body: wireBody,
      created_at: createdAt,
    };

    // Keep plaintext mapped for instant optimistic display & confirmed ID handoff
    setDecryptedMap((prev) => ({ ...prev, [tempId]: trimmed }));

    // Optimistically show message & clear input immediately
    broadcastTyping(false);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(12);
    }
    if (replyToId) {
      setReplyMap((prev) => ({ ...prev, [tempId]: replyToId }));
    }
    setMessages((m) => [...m, optimisticMsg]);
    if (body === text) {
      setText('');
      if (inputRef.current) inputRef.current.style.height = 'auto';
    }
    setReplyingTo(null);
    setTimeout(() => scrollMessagesToBottom(true), 30);

    // If offline, store in local phone outbox queue for auto-send on reconnect
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      enqueueMessage({ tempId, chatId, body: wireBody, createdAt, replyToId });
      return;
    }

    try {
      const r = await sendMessage({ chatId, body: wireBody, replyToId });
      if (r.error) {
        setMessages((m) => m.filter((x) => x.id !== tempId));
        if (body === text) setText(trimmed);
        setError(r.error);
        return;
      }
      if (r.messageId) {
        const confirmedId = r.messageId;
        const stableKey = clientKeysRef.current.get(tempId) ?? `msg-${tempId}`;
        clientKeysRef.current.set(confirmedId, stableKey);
        initialIdsRef.current.add(confirmedId);

        saveOwnMessageCache(chatId, confirmedId, trimmed);
        setDecryptedMap((prev) => ({ ...prev, [confirmedId]: trimmed }));

        if (replyToId) {
          setReplyMap((prev) => {
            const next = { ...prev, [confirmedId]: replyToId };
            delete next[tempId];
            return next;
          });
          channelRef.current
            ?.send({
              type: 'broadcast',
              event: 'reply_link',
              payload: { messageId: confirmedId, replyToId },
            })
            .catch(() => { });
        }

        setMessages((prev) => {
          // If Realtime already replaced tempId with confirmedId, leave it as-is
          if (prev.some((x) => x.id === confirmedId)) {
            return prev.filter((x) => x.id !== tempId);
          }
          return prev.map((x) => (x.id === tempId ? { ...x, id: confirmedId } : x));
        });
      }
      playSendSound();
    } catch {
      // Network failure mid-flight: queue locally instead of dropping the message
      enqueueMessage({ tempId, chatId, body: wireBody, createdAt, replyToId });
    }
  }

  const sendRef = useRef<typeof send | null>(null);
  sendRef.current = send;

  const cleanupRecordingResources = useCallback(() => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (recStreamRef.current) {
      recStreamRef.current.getTracks().forEach((t) => t.stop());
      recStreamRef.current = null;
    }
    if (recAudioCtxRef.current) {
      recAudioCtxRef.current.close().catch(() => {});
      recAudioCtxRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cleanupRecordingResources();
    };
  }, [cleanupRecordingResources]);

  const finishAndUploadVoiceNote = useCallback(
    async (chunks: Blob[], mimeType: string) => {
      const elapsedMs = Date.now() - recStartedAtRef.current;
      if (elapsedMs < 1000) {
        showToast('Record at least 1 second');
        return;
      }
      const elapsedSec = Math.min(300, Math.max(1, Math.round(elapsedMs / 1000)));
      const rawBlob = new Blob(chunks, { type: mimeType || 'audio/webm' });
      if (rawBlob.size === 0) {
        setError('Voice note could not be captured. Try again.');
        return;
      }

      setUploadingVoice(true);
      try {
        const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
        const encrypted = Boolean(chatKeyRef.current);
        const uploadBytes = encrypted
          ? await encryptBytes(chatKeyRef.current!, rawBytes)
          : rawBytes;
        const copy = new Uint8Array(uploadBytes.byteLength);
        copy.set(uploadBytes);

        const fd = new FormData();
        fd.append('chatId', chatId);
        fd.append('file', new Blob([copy.buffer], { type: 'application/octet-stream' }), 'voice.enc');

        const uploadResp = await fetch('/api/voice-notes/upload', {
          method: 'POST',
          body: fd,
        });
        const res = (await uploadResp.json().catch(() => ({}))) as { path?: string; error?: string };
        if (!uploadResp.ok || res.error || !res.path) {
          // Fallback to server action if route unavailable
          const actionRes = uploadResp.status === 404 ? await uploadVoiceNote(fd) : res;
          if (!actionRes.path) {
            setError(actionRes.error || 'Could not send voice note.');
            return;
          }
          res.path = actionRes.path;
        }

        const samples = recPeaksRef.current;
        const bucketCount = 24;
        const peaks: number[] = [];
        for (let i = 0; i < bucketCount; i++) {
          const startIdx = Math.floor((i * samples.length) / bucketCount);
          const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * samples.length) / bucketCount));
          let max = 0.25;
          for (let j = startIdx; j < endIdx && j < samples.length; j++) {
            if (samples[j] > max) max = samples[j];
          }
          peaks.push(Number(Math.min(1, Math.max(0.2, max)).toFixed(2)));
        }

        const payload = encodeVoicePayload({
          path: res.path,
          mime: mimeType || 'audio/webm',
          durationSec: elapsedSec,
          peaks,
          encrypted,
        });
        if (sendRef.current) {
          await sendRef.current(payload, { skipContactCheck: true });
        }
      } catch {
        setError('Could not send voice note.');
      } finally {
        setUploadingVoice(false);
      }
    },
    [chatId, showToast]
  );

  const startVoiceRecording = async () => {
    if (recording || uploadingVoice || chatEnded) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      openPermissionsModal({
        focus: 'microphone',
        reason: 'Microphone access is needed to record and send voice notes.',
      });
      setError('Microphone permission is required for voice notes.');
      return;
    }
    setError(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
      const mimeType = candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      recStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recChunksRef.current = [];
      recPeaksRef.current = [];
      recCancelledRef.current = false;
      recStartedAtRef.current = Date.now();
      setRecSeconds(0);
      setRecLevels(Array(18).fill(0.25));
      setRecording(true);

      let analyser: AnalyserNode | null = null;
      let freqData: Uint8Array<ArrayBuffer> | null = null;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          recAudioCtxRef.current = ctx;
        }
      } catch {
        // Visual meter optional
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const chunks = [...recChunksRef.current];
        const actualMime = recorder.mimeType || mimeType || 'audio/webm';
        const cancelled = recCancelledRef.current;
        cleanupRecordingResources();
        setRecording(false);
        if (!cancelled && chunks.length > 0) {
          finishAndUploadVoiceNote(chunks, actualMime);
        }
      };

      recorder.start();
      recTimerRef.current = setInterval(() => {
        const secs = Math.floor((Date.now() - recStartedAtRef.current) / 1000);
        setRecSeconds(secs);
        if (analyser && freqData) {
          analyser.getByteFrequencyData(freqData);
          let sum = 0;
          for (let i = 0; i < freqData.length; i++) sum += freqData[i];
          const avg = Math.min(1, Math.max(0.2, sum / (freqData.length * 140)));
          recPeaksRef.current.push(avg);
          setRecLevels((prev) => [...prev.slice(1), avg]);
        } else {
          const fallbackLevel = 0.35 + Math.random() * 0.45;
          recPeaksRef.current.push(fallbackLevel);
          setRecLevels((prev) => [...prev.slice(1), fallbackLevel]);
        }
        if (secs >= 300 && mediaRecorderRef.current?.state === 'recording') {
          mediaRecorderRef.current.stop();
        }
      }, 200);
    } catch {
      cleanupRecordingResources();
      setRecording(false);
      openPermissionsModal({
        focus: 'microphone',
        reason: 'Allow microphone access to record and send voice notes.',
      });
      setError('Microphone permission is required for voice notes.');
    }
  };

  const stopAndSendVoiceRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      recCancelledRef.current = false;
      mediaRecorderRef.current.stop();
    }
  };

  const cancelVoiceRecording = () => {
    recCancelledRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecordingResources();
      setRecording(false);
    }
  };

  const toggleMute = () => {
    const next = !soundMuted;
    setSoundMutedState(next);
    setSoundMuted(next);
    if (!next) {
      playSendSound();
    }
  };

  const handleLeaveChat = async () => {
    setIsLeaving(true);
    try {
      await channelRef.current
        ?.send({
          type: 'broadcast',
          event: 'chat_ended',
          payload: { byUserId: me },
        })
        .catch(() => { });

      const res = await leaveChat(chatId);
      if (res.error) {
        setError(res.error);
        setShowLeaveModal(false);
        setIsLeaving(false);
        return;
      }
      router.push('/chats');
      router.refresh();
    } catch {
      setError('Could not leave chat. Please try again.');
      setShowLeaveModal(false);
      setIsLeaving(false);
    }
  };

  const handleInputFocus = () => {
    // Scroll only the internal message list after the mobile keyboard finishes opening
    setTimeout(() => {
      if (isAtBottomRef.current) {
        scrollMessagesToBottom(false);
      }
    }, 180);
  };

  return (
    <div
      className="fixed inset-x-0 mx-auto flex w-full max-w-[480px] flex-col overflow-hidden bg-bg shadow-sm"
      style={{
        height: viewport ? `${viewport.height}px` : '100dvh',
        top: viewport ? `${viewport.top}px` : '0px',
      }}
    >
      {/* ── Sleek Official App Header ── */}
      <header className="relative z-40 flex h-[56px] shrink-0 items-center justify-between border-b border-line bg-surface/95 px-3 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/chats"
            aria-label="Back to chats"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink active:bg-surface-alt transition"
          >
            <Icon name="back" size={20} />
          </Link>
          <button
            type="button"
            onClick={() => otherProfilePreview && setShowFriendProfile(true)}
            disabled={!otherProfilePreview}
            aria-label={`View ${otherName}'s profile`}
            className="flex min-w-0 items-center gap-2.5 text-left transition active:opacity-75 disabled:cursor-default"
          >
            <Avatar name={otherName} scarf={otherScarf} avatar={otherAvatar} size={36} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate font-display text-[15px] font-bold leading-5 text-ink">{otherName}</h1>
                <VerifiedBadge accountType={otherAccountType} verified={otherSchoolVerified} size={14} />
              </div>
              <p className="flex items-center gap-1 text-[11px] font-semibold text-primary">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${otherTyping
                    ? 'bg-primary animate-ping'
                    : isOtherOnline
                      ? 'bg-[#25D366]'
                      : 'bg-muted/60'
                    }`}
                />
                <span>
                  {otherTyping
                    ? 'pecking a reply…'
                    : isOtherOnline
                      ? 'online'
                      : mounted && otherLastSeenAt
                        ? formatLastSeen(otherLastSeenAt)
                        : 'Tap to view profile'}
                </span>
              </p>
            </div>
          </button>
        </div>

        <div className="relative flex items-center gap-1.5">
          {isMuted && (
            <span title="Chat muted" className="flex items-center text-muted" aria-label="Muted">
              <Icon name="bellOff" size={16} />
            </span>
          )}
          {paperBody && (
            <button
              type="button"
              onClick={() => setShowPaper((prev) => !prev)}
              aria-label={showPaper ? 'Hide paper' : 'View paper'}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-bold transition active:scale-95 ${showPaper
                ? 'border-primary bg-primary text-on-primary'
                : 'border-line bg-surface-alt text-ink hover:bg-line'
                }`}
            >
              <Icon name="paper" size={16} />
              <span>Paper</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowHeaderMenu((prev) => !prev)}
            aria-label="Chat options"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-surface-alt active:scale-95 transition"
          >
            <span className="text-[16px] font-bold leading-none">⋮</span>
          </button>

          <AnimatePresence>
            {showHeaderMenu && (
              <motion.div
                initial={{ opacity: 0, scale: 0.92, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: -4 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                className="origin-top-right absolute right-0 top-10 z-50 w-52 rounded-2xl border border-line bg-surface p-1.5 shadow-xl"
              >
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setShowSearch((prev) => !prev);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-ink hover:bg-surface-alt"
                >
                  <Icon name="search" size={16} />
                  <span>Search in chat</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setShowStarredDrawer(true);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-ink hover:bg-surface-alt"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon name="star" size={16} />
                    <span>Starred messages</span>
                  </span>
                  {starredMessages.length > 0 && (
                    <span className="text-[11px] font-bold text-primary">{starredMessages.length}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleToggleMuteChat}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-ink hover:bg-surface-alt"
                >
                  <Icon name={isMuted ? 'bell' : 'bellOff'} size={16} />
                  <span>{isMuted ? 'Unmute notifications' : 'Mute notifications'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    toggleMute();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-ink hover:bg-surface-alt"
                >
                  <Icon name={soundMuted ? 'volume' : 'volumeOff'} size={16} />
                  <span>{soundMuted ? 'Unmute sounds' : 'Mute sounds'}</span>
                </button>
                <div className="my-1 h-[1px] bg-line/70" />
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setShowClearModal(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-ink hover:bg-surface-alt"
                >
                  <Icon name="broom" size={16} />
                  <span>Clear chat</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setShowLeaveModal(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-danger hover:bg-danger/10"
                >
                  <Icon name="bird" size={16} />
                  <span>Fly away (Leave)</span>
                </button>
                <Link
                  href={`/report?chat=${chatId}`}
                  onClick={() => setShowHeaderMenu(false)}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-danger hover:bg-danger/10"
                >
                  <Icon name="flag" size={16} />
                  <span>Report or block</span>
                </Link>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      {/* ── Search in Chat Bar ── */}
      {showSearch && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface-alt px-3 py-2">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchMatchIdx(0);
            }}
            placeholder="Search messages…"
            autoFocus
            className="h-9 min-w-0 flex-1 rounded-full border border-line bg-surface px-3.5 text-[13px] text-ink focus:border-primary focus:outline-none"
          />
          {searchQuery.trim() && (
            <span className="shrink-0 text-[11px] font-bold text-muted">
              {searchMatches.length > 0 ? `${searchMatchIdx + 1}/${searchMatches.length}` : '0/0'}
            </span>
          )}
          <button
            type="button"
            disabled={searchMatches.length === 0}
            onClick={() => {
              const nextIdx = (searchMatchIdx - 1 + searchMatches.length) % searchMatches.length;
              setSearchMatchIdx(nextIdx);
              scrollToMessage(searchMatches[nextIdx]);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-[12px] font-bold disabled:opacity-40"
          >
            ↑
          </button>
          <button
            type="button"
            disabled={searchMatches.length === 0}
            onClick={() => {
              const nextIdx = (searchMatchIdx + 1) % searchMatches.length;
              setSearchMatchIdx(nextIdx);
              scrollToMessage(searchMatches[nextIdx]);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-[12px] font-bold disabled:opacity-40"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={() => {
              setShowSearch(false);
              setSearchQuery('');
            }}
            className="px-1.5 text-[12px] font-bold text-muted hover:text-ink"
          >
            ✕
          </button>
        </div>
      )}

      {/* ── Pinned Message Banner ── */}
      {pinnedMessageId && messagesById.get(pinnedMessageId) && !deletedForAll.includes(pinnedMessageId) && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-primary/8 px-4 py-1.5">
          <button
            type="button"
            onClick={() => scrollToMessage(pinnedMessageId)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <Icon name="thumbtack" size={14} />
            <p className="truncate text-[12.5px] font-semibold text-ink">
              {getPreviewLabel(messagesById.get(pinnedMessageId)!)}
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleTogglePin(messagesById.get(pinnedMessageId)!)}
            aria-label="Unpin message"
            className="text-[11px] font-bold text-muted hover:text-ink"
          >
            ✕
          </button>
        </div>
      )}

      {/* ── Offline / Queue Sync Banner ── */}
      {(isOffline || isSyncingQueue) && (
        <div
          className={`shrink-0 px-4 py-1.5 text-center text-[11.5px] font-semibold ${isSyncingQueue ? 'bg-primary/15 text-primary' : 'bg-amber-100 text-amber-900'
            }`}
        >
          {isSyncingQueue
            ? 'Back online — sending queued messages…'
            : 'You are offline — messages will queue and send automatically when reconnected'}
        </div>
      )}

      {/* ── Collapsible Original Paper Drawer ── */}
      {showPaper && paperBody && (
        <div className="shrink-0 border-b border-line bg-surface-alt/70 px-4 py-3 shadow-inner transition">
          <div className="flex items-center justify-between pb-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Original Paper</p>
            <button
              type="button"
              onClick={() => setShowPaper(false)}
              className="text-[12px] font-bold text-muted hover:text-ink"
            >
              Close ✕
            </button>
          </div>
          <p className="line-clamp-4 text-label leading-relaxed text-ink">{paperBody}</p>
        </div>
      )}

      {/* ── Blocked / Chat Ended Notice ── */}
      {isBlocked ? (
        <div className="flex-1 p-5">
          <Notice title="You blocked this person">Unblock them in Settings to keep chatting.</Notice>
        </div>
      ) : chatEnded ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-surface-alt">
            <Icon name="bird" size={34} />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-[18px] font-bold text-ink">
              {otherName} flew away
            </h2>
            <p className="text-label text-muted">
              This conversation has ended and the chat has been closed.
            </p>
          </div>
          <LinkButton href="/chats" className="w-full max-w-[240px]">
            Back to Chats
          </LinkButton>
        </div>
      ) : (
        <>
          {/* ── Messages Stream ── */}
          <div
            ref={messagesContainerRef}
            onClick={() => {
              setActiveReactionMenuMsgId(null);
              setShowHeaderMenu(false);
            }}
            className="flex-1 overflow-y-auto px-4 py-3 overscroll-y-contain"
            aria-live="polite"
          >
            {/* Context anchor at start of chat */}
            {paperBody ? (
              <div className="mx-auto mb-3 max-w-[90%] rounded-card border border-line bg-surface-alt/40 p-3 text-center">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Started with this paper</p>
                <p className="mt-1 line-clamp-3 text-label italic text-ink">&ldquo;{paperBody}&rdquo;</p>
              </div>
            ) : (
              <div className="mx-auto mb-4 flex max-w-[88%] flex-col items-center gap-1.5 rounded-card border border-line/70 bg-surface/60 px-4 py-4 text-center">
                <Avatar name={otherName} scarf={otherScarf} avatar={otherAvatar} size={54} />
                <div className="flex items-center gap-1.5">
                  <p className="font-display text-[16px] font-bold text-ink">{otherName}</p>
                  <VerifiedBadge accountType={otherAccountType} verified={otherSchoolVerified} size={15} />
                </div>
                {otherUserTag && (
                  <p className="text-[12.5px] font-medium text-muted">@{otherUserTag}</p>
                )}
                <p className="mt-0.5 text-[12px] text-muted">Direct chat on Gist Bird</p>
              </div>
            )}

            {/* E2EE & 48h auto-clear notice */}
            <div className="mx-auto mb-3 flex justify-center">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-line/70 bg-surface/80 px-3 py-1 text-[11px] font-semibold text-muted shadow-2xs">
                <Icon name={chatKey ? 'lock' : 'clock'} size={12} className={chatKey ? 'text-primary' : 'text-muted'} />
                <span>
                  {chatKey
                    ? 'End-to-end encrypted · Chats auto-clear after 48h'
                    : `Chats auto-clear after 48h · E2E syncs when ${otherName} is online`}
                </span>
              </div>
            </div>

            {hasOlderMessages && messages.length > 0 && (
              <div className="mb-3 flex justify-center">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={async () => {
                    const firstPositive = messages.find((m) => m.id > 0);
                    if (!firstPositive || loadingOlder) return;
                    setLoadingOlder(true);
                    try {
                      const res = await loadOlderMessages({ chatId, beforeId: firstPositive.id });
                      setHasOlderMessages(res.hasMore);
                      if (res.messages.length > 0) {
                        res.messages.forEach((m) => initialIdsRef.current.add(m.id));
                        setMessages((prev) => {
                          const seen = new Set(prev.map((x) => x.id));
                          return [...res.messages.filter((x) => !seen.has(x.id)), ...prev];
                        });
                      }
                    } finally {
                      setLoadingOlder(false);
                    }
                  }}
                  className="rounded-full border border-line bg-surface px-4 py-1.5 text-[12px] font-bold text-primary shadow-xs transition active:scale-95 disabled:opacity-50"
                >
                  {loadingOlder ? 'Loading…' : 'Load older messages'}
                </button>
              </div>
            )}

            {visibleMessages.map((m, index) => {
              const isMine = m.sender_id === me;
              const prevMsg = index > 0 ? visibleMessages[index - 1] : null;
              const nextMsg = index < visibleMessages.length - 1 ? visibleMessages[index + 1] : null;
              const prevDate = prevMsg ? formatDateDivider(prevMsg.created_at) : null;
              const currentDate = formatDateDivider(m.created_at);
              const nextDate = nextMsg ? formatDateDivider(nextMsg.created_at) : null;
              const showDateDivider = index === 0 || prevDate !== currentDate;
              const msgReactions = reactions[m.id] || [];
              const parentId = replyMap[m.id];
              const parentMsg = parentId ? messagesById.get(parentId) : undefined;
              const childReplies = repliesByParent.get(m.id) ?? [];
              const isReplyTarget = replyingTo?.id === m.id;
              const isDimmedByReplyFocus = Boolean(replyingTo) && !isReplyTarget;
              const isDeletedAll = deletedForAll.includes(m.id);
              const isEdited = editedIds.includes(m.id);
              const isStarred = starredIds.includes(m.id);
              const isSearchMatch = searchMatches[searchMatchIdx] === m.id;
              const isNewMsg = !initialIdsRef.current.has(m.id);

              const sameAsPrev =
                Boolean(prevMsg) &&
                !showDateDivider &&
                prevMsg!.sender_id === m.sender_id &&
                !parentMsg &&
                (reactions[prevMsg!.id]?.length ?? 0) === 0 &&
                Math.abs(new Date(m.created_at).getTime() - new Date(prevMsg!.created_at).getTime()) <= 120_000;

              const sameAsNext =
                Boolean(nextMsg) &&
                currentDate === nextDate &&
                nextMsg!.sender_id === m.sender_id &&
                !replyMap[nextMsg!.id] &&
                msgReactions.length === 0 &&
                Math.abs(new Date(nextMsg!.created_at).getTime() - new Date(m.created_at).getTime()) <= 120_000;

              const bubbleShape = isMine
                ? sameAsPrev && sameAsNext
                  ? 'rounded-[18px] rounded-r-[6px]'
                  : sameAsPrev
                  ? 'rounded-[18px] rounded-tr-[6px] rounded-br-[4px]'
                  : sameAsNext
                  ? 'rounded-[18px] rounded-br-[6px]'
                  : 'rounded-[18px] rounded-br-[4px]'
                : sameAsPrev && sameAsNext
                ? 'rounded-[18px] rounded-l-[6px]'
                : sameAsPrev
                ? 'rounded-[18px] rounded-tl-[6px] rounded-bl-[4px]'
                : sameAsNext
                ? 'rounded-[18px] rounded-bl-[6px]'
                : 'rounded-[18px] rounded-bl-[4px]';

              const showMetaRow = !sameAsNext || m.id < 0 || isStarred || isEdited;

              return (
                <motion.div
                  key={getMessageKey(m.id)}
                  initial={isNewMsg ? { opacity: 0, y: 12, scale: 0.96 } : false}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  ref={(el) => {
                    messageRefs.current[m.id] = el;
                  }}
                  className={`${sameAsPrev ? 'mt-0.5' : 'mt-2.5'} transition-opacity duration-150 ${isReplyTarget ? 'relative z-20' : ''
                    } ${isDimmedByReplyFocus ? 'opacity-50' : ''}`}
                >
                  {showDateDivider && currentDate && (
                    <div className="my-2.5 flex justify-center">
                      <span className="rounded-full border border-line/60 bg-surface/90 px-3 py-0.5 text-[11px] font-semibold text-muted shadow-2xs backdrop-blur-xs select-none">
                        {currentDate}
                      </span>
                    </div>
                  )}

                  <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`group relative flex flex-col ${isMine ? 'items-end' : 'items-start'
                        } max-w-[84%]`}
                    >
                      {/* iMessage-style Parent Preview & Curved Thread Connector */}
                      {parentMsg && (
                        <div className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} mb-0.5`}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setFocusedThreadRootId(parentMsg.id);
                            }}
                            className={`max-w-[230px] rounded-[14px] border border-line/60 bg-surface-alt/85 px-2.5 py-1 text-left text-[12px] text-muted shadow-2xs transition active:scale-95 ${isMine ? 'mr-3' : 'ml-3'
                              }`}
                          >
                            <span className="block text-[10px] font-bold text-primary">
                              {parentMsg.sender_id === me ? 'You' : otherName}
                            </span>
                            <span className="line-clamp-1 break-words">{getPreviewLabel(parentMsg)}</span>
                          </button>
                          <svg
                            width="24"
                            height="14"
                            viewBox="0 0 24 14"
                            fill="none"
                            aria-hidden="true"
                            className={`text-line ${isMine ? 'mr-2 -scale-x-100' : 'ml-2'}`}
                          >
                            <path
                              d="M4 0 C4 9, 10 12, 24 12"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                            />
                          </svg>
                        </div>
                      )}

                      <motion.div
                        drag={m.id > 0 && !isDeletedAll ? 'x' : false}
                        dragDirectionLock
                        dragConstraints={{ left: 0, right: 54 }}
                        dragElastic={0.18}
                        dragSnapToOrigin
                        onDragStart={() => {
                          wasDraggingRef.current = true;
                        }}
                        onDragEnd={(_, info) => {
                          if (m.id > 0 && !isDeletedAll && info.offset.x > 36) {
                            startReply(m);
                          }
                          setTimeout(() => {
                            wasDraggingRef.current = false;
                          }, 120);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (wasDraggingRef.current) return;
                          if (!isDeletedAll) {
                            setActiveReactionMenuMsgId((curr) => (curr === m.id ? null : m.id));
                          }
                        }}
                        className={`relative w-full cursor-pointer ${bubbleShape} px-3.5 ${showMetaRow ? 'pt-2 pb-1.5' : 'py-2'} text-[15px] leading-relaxed shadow-xs select-none ${isMine
                          ? 'bg-primary text-on-primary font-medium'
                          : 'border border-line bg-surface text-ink'
                          } ${isReplyTarget || isSearchMatch ? 'ring-2 ring-primary/60 shadow-md' : ''}`}
                      >
                        {isDeletedAll ? (
                          <p className="flex items-center gap-1.5 italic opacity-75 text-[13.5px]">
                            <Icon name="ban" size={14} />
                            <span>This message was deleted</span>
                          </p>
                        ) : (() => {
                          const displayBody = getDisplayBody(m);
                          const voicePayload = parseVoicePayload(displayBody);
                          if (voicePayload) {
                            return (
                              <VoiceNoteBubble
                                chatId={chatId}
                                payload={voicePayload}
                                chatKey={chatKey}
                                isMine={isMine}
                              />
                            );
                          }
                          return <p className="whitespace-pre-wrap break-words">{displayBody}</p>;
                        })()}
                        {showMetaRow && (
                        <div
                          className={`mt-0.5 flex items-center justify-end gap-1 text-[10.5px] leading-none select-none ${isMine ? 'text-white/80' : 'text-muted'
                            }`}
                        >
                          {isStarred && !isDeletedAll && (
                            <span title="Starred" className="inline-flex items-center">
                              <Icon name="star" size={11} />
                            </span>
                          )}
                          {isEdited && !isDeletedAll && <span className="italic opacity-80">edited</span>}
                          <span suppressHydrationWarning>{formatMessageTime(m.created_at)}</span>
                          {isMine &&
                            (m.id < 0 ? (
                              <svg
                                className="h-2.5 w-2.5 text-white/70 animate-pulse"
                                viewBox="0 0 16 16"
                                fill="currentColor"
                                aria-label="Sending"
                              >
                                <path d="M8 3.5a.5.5 0 0 0-1 0V8a.5.5 0 0 0 .252.434l3.5 2a.5.5 0 0 0 .496-.868L8 7.71V3.5z" />
                                <path d="M8 16A8 8 0 1 0 8 0a8 8 0 0 0 0 16zm7-8A7 7 0 1 1 1 8a7 7 0 0 1 14 0z" />
                              </svg>
                            ) : (
                              (() => {
                                const isRead =
                                  Boolean(otherLastReadAt) &&
                                  new Date(m.created_at).getTime() <=
                                  new Date(otherLastReadAt!).getTime() + 1000;
                                return (
                                  <svg
                                    className={`h-3 w-3 ${isRead ? 'text-[#34B7F1]' : 'text-white/80'
                                      } transition-colors duration-300`}
                                    viewBox="0 0 16 15"
                                    fill="none"
                                    xmlns="http://www.w3.org/2000/svg"
                                    aria-label={isRead ? 'Read' : 'Delivered'}
                                  >
                                    <path
                                      d="M14.5 4L6.5 12L2 7.5"
                                      stroke="currentColor"
                                      strokeWidth="1.6"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                    <path
                                      d="M10.5 4L5.5 9"
                                      stroke="currentColor"
                                      strokeWidth="1.6"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                  </svg>
                                );
                              })()
                            ))}
                        </div>
                        )}
                      </motion.div>

                      {/* iMessage "N Replies" Thread Link */}
                      {childReplies.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFocusedThreadRootId(m.id);
                          }}
                          className="mt-1 text-[11px] font-bold text-primary hover:underline active:opacity-75"
                        >
                          {childReplies.length === 1 ? '1 Reply' : `${childReplies.length} Replies`}
                        </button>
                      )}

                      {/* Docked Reactions */}
                      {msgReactions.length > 0 && (
                        <div
                          className={`mt-1 flex flex-wrap gap-1 ${isMine ? 'justify-end' : 'justify-start'
                            }`}
                        >
                          {msgReactions.map((r) => {
                            const em = getEmoji(r.emoji);
                            if (!em) return null;
                            const myReaction = r.users.includes(me);
                            return (
                              <button
                                key={r.emoji}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleReactionSelect(m.id, r.emoji);
                                }}
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold shadow-2xs backdrop-blur-xs transition active:scale-95 ${myReaction
                                  ? 'border-primary/40 bg-primary/10 text-primary'
                                  : 'border-line/80 bg-surface text-ink'
                                  }`}
                                title={
                                  myReaction
                                    ? 'Remove your reaction'
                                    : `React with ${em.label}`
                                }
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={em.file}
                                  alt=""
                                  className="h-3.5 w-3.5 object-contain"
                                />
                                {r.users.length > 1 && <span>{r.users.length}</span>}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })}

            {/* ── Bird-Eating-Seed Typing Indicator ── */}
            <AnimatePresence>
              {otherTyping && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.94 }}
                  transition={{ duration: 0.2 }}
                  className="flex justify-start"
                  aria-label={`${otherName} is typing`}
                >
                  <div className="inline-flex items-center gap-2 rounded-[18px] rounded-bl-[4px] border border-line bg-surface px-3.5 py-2 shadow-xs">
                    <BirdTypingAnimation className="h-7 w-auto" />
                    <span className="text-[12px] font-semibold text-muted">typing…</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div ref={bottom} />

            {showScrollFab && (
              <div className="sticky bottom-2 z-30 flex justify-center pointer-events-none">
                <button
                  type="button"
                  onClick={() => {
                    scrollMessagesToBottom(true);
                    setHasNewBelow(false);
                  }}
                  className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-[12px] font-bold text-primary shadow-lg transition active:scale-95"
                >
                  <span>↓</span>
                  <span>{hasNewBelow ? 'New message' : 'Jump to latest'}</span>
                </button>
              </div>
            )}
          </div>

          {/* ── Bottom Input Section ── */}
          <div className="shrink-0 border-t border-line bg-surface px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-xs">
            {replyingTo && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-alt/80 px-3 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold text-primary">
                    Replying to {replyingTo.sender_id === me ? 'yourself' : otherName}
                  </p>
                  <p className="truncate text-[12px] text-muted">{getPreviewLabel(replyingTo)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-[12px] font-bold text-muted hover:text-ink"
                >
                  ✕
                </button>
              </div>
            )}

            {messages.length === 0 && (
              <div className="mb-2 space-y-1.5">
                <p className="text-[12px] font-bold text-muted">Need a starter?</p>
                <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  {starters.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="shrink-0 rounded-full border border-line bg-surface-alt px-3 py-1 text-[12px] font-semibold text-ink active:scale-95 transition"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {hasContact && (
              <div className="mb-2">
                <Notice tone="gentle" title={CONTACT_NOTICE.title}>
                  Chat first. Share contact details later, once you know each other.
                </Notice>
              </div>
            )}

            {error && !hasContact && (
              <div className="mb-2 space-y-1.5">
                <Notice tone="err" title="Message not sent">{error}</Notice>
                {/microphone|permission/i.test(error) && (
                  <button
                    type="button"
                    onClick={() =>
                      openPermissionsModal({
                        focus: 'microphone',
                        reason: 'Allow microphone access to record and send voice notes.',
                      })
                    }
                    className="ml-1 text-[12px] font-bold text-primary underline"
                  >
                    Fix permissions
                  </button>
                )}
              </div>
            )}

            {recording ? (
              <div className="flex items-center gap-2 rounded-[24px] border-[1.5px] border-coral/50 bg-surface-alt px-3 py-1.5">
                <button
                  type="button"
                  onClick={cancelVoiceRecording}
                  aria-label="Cancel voice note"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-danger transition active:scale-95"
                >
                  <Icon name="trash" size={17} />
                </button>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-coral animate-pulse" />
                <span className="w-[74px] shrink-0 font-display text-[12px] font-bold text-ink tabular-nums">
                  {formatVoiceDuration(recSeconds)} / 5:00
                </span>
                <div className="flex h-6 flex-1 items-center gap-[2px] overflow-hidden">
                  {recLevels.map((lvl, idx) => (
                    <span
                      key={idx}
                      className="flex-1 rounded-full bg-primary transition-[height] duration-100"
                      style={{ height: `${Math.max(20, Math.round(lvl * 100))}%` }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={stopAndSendVoiceRecording}
                  aria-label="Send voice note"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary transition active:scale-95"
                >
                  <Icon name="sent" size={18} />
                </button>
              </div>
            ) : (
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={text}
                  onChange={(e) => handleTextChange(e.target.value)}
                  onFocus={handleInputFocus}
                  onKeyDown={(e) => {
                    const isTouch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
                    if (e.key === 'Enter' && !e.shiftKey && !isTouch) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  maxLength={50000}
                  autoComplete="off"
                  inputMode="text"
                  placeholder={uploadingVoice ? 'Sending encrypted voice note…' : 'Say something real…'}
                  aria-label="Message"
                  className="max-h-[140px] min-h-[46px] min-w-0 flex-1 resize-none overflow-y-auto select-text touch-manipulation rounded-[22px] border-[1.5px] border-line bg-bg px-4 py-2.5 text-[16px] leading-[22px] text-ink placeholder:text-muted focus:border-primary focus:bg-surface focus:outline-none transition"
                />
                {text.trim() ? (
                  <button
                    type="submit"
                    aria-label="Send"
                    disabled={uploadingVoice || hasContact}
                    className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-primary text-on-primary active:scale-95 disabled:bg-line disabled:text-muted transition"
                  >
                    <Icon name="sent" size={20} />
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="Record voice note"
                    disabled={uploadingVoice}
                    onClick={startVoiceRecording}
                    className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-line bg-surface-alt text-primary active:scale-95 disabled:opacity-50 transition"
                  >
                    {uploadingVoice ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                    ) : (
                      <Icon name="mic" size={20} />
                    )}
                  </button>
                )}
              </form>
            )}
          </div>
        </>
      )}

      {/* ── Fly Away (Leave Chat) Confirmation Modal ── */}
      <AnimatePresence>
        {showLeaveModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            onClick={() => !isLeaving && setShowLeaveModal(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              className="w-full max-w-[340px] rounded-2xl border border-line bg-surface p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-alt">
                  <Icon name="bird" size={26} />
                </div>
                <h3 className="mt-2 font-display text-[17px] font-bold text-ink">
                  Fly away from this chat?
                </h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                  This will close the conversation and remove its messages for both of you. You can always meet new birds on the tree.
                </p>
              </div>
              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={isLeaving}
                  onClick={handleLeaveChat}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-btn bg-danger px-4 text-[13px] font-bold text-on-primary transition active:scale-95 disabled:opacity-60"
                >
                  {isLeaving ? 'Flying away…' : 'Yes, Fly Away'}
                </button>
                <button
                  type="button"
                  disabled={isLeaving}
                  onClick={() => setShowLeaveModal(false)}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-btn border border-line bg-surface text-[13px] font-bold text-muted transition hover:text-ink disabled:opacity-60"
                >
                  Stay in Chat
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── iMessage Focused Reply Thread Overlay ── */}
      <AnimatePresence>
        {focusedThreadRootId && messagesById.get(focusedThreadRootId) && (() => {
          const root = messagesById.get(focusedThreadRootId)!;
          const threadReplies = repliesByParent.get(focusedThreadRootId) ?? [];
          const rootIsMine = root.sender_id === me;

          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setFocusedThreadRootId(null)}
              className="fixed inset-0 z-50 flex flex-col justify-between bg-bg/80 p-4 backdrop-blur-md"
            >
              <div className="mx-auto flex w-full max-w-[460px] items-center justify-between pt-2">
                <span className="text-[12px] font-bold uppercase tracking-wider text-muted">
                  Reply Thread
                </span>
                <button
                  type="button"
                  onClick={() => setFocusedThreadRootId(null)}
                  className="rounded-full bg-surface px-3.5 py-1.5 text-[12px] font-bold text-primary shadow-xs border border-line"
                >
                  Done
                </button>
              </div>

              <div
                onClick={(e) => e.stopPropagation()}
                className="mx-auto my-4 w-full max-w-[460px] flex-1 overflow-y-auto space-y-2 py-4"
              >
                {/* Root Message */}
                <div className={`flex ${rootIsMine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[82%] rounded-[18px] px-3.5 py-2.5 text-[15px] leading-relaxed shadow-md ${rootIsMine
                      ? 'rounded-br-[4px] bg-primary text-on-primary font-medium'
                      : 'rounded-bl-[4px] border border-line bg-surface text-ink'
                      }`}
                  >
                    <p className="text-[10px] font-bold opacity-75 mb-0.5">
                      {rootIsMine ? 'You' : otherName}
                    </p>
                    <p className="whitespace-pre-wrap break-words">{getPreviewLabel(root)}</p>
                    <p className="mt-1 text-right text-[10px] opacity-75">
                      {formatMessageTime(root.created_at)}
                    </p>
                  </div>
                </div>

                {/* Curved connector + Thread Replies */}
                {threadReplies.map((rep) => {
                  const repIsMine = rep.sender_id === me;
                  return (
                    <div key={rep.id} className="space-y-1">
                      <div className={`flex ${repIsMine ? 'justify-end pr-4' : 'justify-start pl-4'}`}>
                        <svg
                          width="24"
                          height="16"
                          viewBox="0 0 24 16"
                          fill="none"
                          aria-hidden="true"
                          className={`text-line ${repIsMine ? '-scale-x-100' : ''}`}
                        >
                          <path
                            d="M4 0 C4 10, 10 14, 24 14"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        </svg>
                      </div>
                      <div className={`flex ${repIsMine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[80%] rounded-[18px] px-3.5 py-2 text-[14.5px] leading-relaxed shadow-xs ${repIsMine
                            ? 'rounded-br-[4px] bg-primary text-on-primary font-medium'
                            : 'rounded-bl-[4px] border border-line bg-surface text-ink'
                            }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{getPreviewLabel(rep)}</p>
                          <p className="mt-0.5 text-right text-[10px] opacity-75">
                            {formatMessageTime(rep.created_at)}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mx-auto flex w-full max-w-[460px] justify-center pb-4">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFocusedThreadRootId(null);
                    startReply(root);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-6 text-[13px] font-bold text-on-primary shadow-md active:scale-95 transition"
                >
                  <Icon name="reply" size={16} />
                  <span>Reply in Thread</span>
                </button>
              </div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* ── Friend Profile Preview Modal ── */}
      {otherProfilePreview && (
        <ProfilePreviewModal
          open={showFriendProfile}
          onClose={() => setShowFriendProfile(false)}
          data={{ ...otherProfilePreview, userId: undefined }}
        />
      )}

      {/* ── WhatsApp Message Context Overlay (Never Covered by Chat) ── */}
      <AnimatePresence>
        {activeReactionMenuMsgId !== null &&
          messagesById.get(activeReactionMenuMsgId) &&
          !deletedForAll.includes(activeReactionMenuMsgId) && (() => {
            const activeMsg = messagesById.get(activeReactionMenuMsgId)!;
            const activeIsMine = activeMsg.sender_id === me;
            const activeReactions = reactions[activeMsg.id] || [];
            const activeIsStarred = starredIds.includes(activeMsg.id);
            const activeIsVoice = Boolean(parseVoicePayload(getDisplayBody(activeMsg)));
            const activeCanEdit =
              activeIsMine &&
              !activeIsVoice &&
              activeMsg.id > 0 &&
              Date.now() - new Date(activeMsg.created_at).getTime() <= 15 * 60 * 1000;

            return (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                onClick={() => setActiveReactionMenuMsgId(null)}
                className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/30 p-4 backdrop-blur-[2px]"
              >
                <motion.div
                  initial={{ scale: 0.92, y: 12, opacity: 0 }}
                  animate={{ scale: 1, y: 0, opacity: 1 }}
                  exit={{ scale: 0.92, y: 12, opacity: 0 }}
                  transition={{ type: 'spring', damping: 24, stiffness: 320 }}
                  onClick={(e) => e.stopPropagation()}
                  className="flex w-full max-w-[340px] flex-col gap-2.5"
                >
                  {/* Emoji Reaction Bar */}
                  <div className="flex items-center justify-between gap-1 rounded-full border border-line/80 bg-surface px-2.5 py-1.5 shadow-xl">
                    {CHAT_EMOJIS.map((em) => {
                      const hasReacted = activeReactions.some(
                        (r) => r.emoji === em.key && r.users.includes(me)
                      );
                      return (
                        <button
                          key={em.key}
                          type="button"
                          onClick={() => handleReactionSelect(activeMsg.id, em.key)}
                          className={`flex h-8 w-8 items-center justify-center rounded-full transition-transform active:scale-125 hover:scale-115 ${hasReacted ? 'bg-primary/20 ring-2 ring-primary' : 'hover:bg-surface-alt'
                            }`}
                          title={em.label}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={em.file}
                            alt={em.label}
                            className="h-5.5 w-5.5 object-contain pointer-events-none"
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected Message Preview */}
                  <div
                    className={`rounded-2xl px-4 py-2.5 text-[14.5px] leading-relaxed shadow-lg ${activeIsMine
                      ? 'bg-primary text-on-primary font-medium'
                      : 'border border-line bg-surface text-ink'
                      }`}
                  >
                    <p className="line-clamp-4 whitespace-pre-wrap break-words">{getPreviewLabel(activeMsg)}</p>
                  </div>

                  {/* WhatsApp Action Sheet */}
                  {activeMsg.id > 0 && (
                    <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xl divide-y divide-line/60 text-[14px] font-semibold text-ink">
                      <button
                        type="button"
                        onClick={() => startReply(activeMsg)}
                        className="flex w-full items-center justify-between px-4 py-3 hover:bg-surface-alt active:bg-surface-alt"
                      >
                        <span>Reply</span>
                        <Icon name="reply" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(activeMsg)}
                        className="flex w-full items-center justify-between px-4 py-3 hover:bg-surface-alt active:bg-surface-alt"
                      >
                        <span>Copy</span>
                        <Icon name="copy" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveReactionMenuMsgId(null);
                          setForwardModalMsg(activeMsg);
                        }}
                        className="flex w-full items-center justify-between px-4 py-3 hover:bg-surface-alt active:bg-surface-alt"
                      >
                        <span>Forward / Share</span>
                        <Icon name="share" size={16} className="text-muted" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleStar(activeMsg)}
                        className="flex w-full items-center justify-between px-4 py-3 hover:bg-surface-alt active:bg-surface-alt"
                      >
                        <span>{activeIsStarred ? 'Unstar' : 'Star'}</span>
                        <Icon name="star" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(activeMsg)}
                        className="flex w-full items-center justify-between px-4 py-3 hover:bg-surface-alt active:bg-surface-alt"
                      >
                        <span>{pinnedMessageId === activeMsg.id ? 'Unpin' : 'Pin'}</span>
                        <Icon name="thumbtack" size={16} />
                      </button>
                      {activeCanEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveReactionMenuMsgId(null);
                            setEditModalMsg(activeMsg);
                          }}
                          className="flex w-full items-center justify-between px-4 py-3 hover:bg-surface-alt active:bg-surface-alt"
                        >
                          <span>Edit</span>
                          <Icon name="pen" size={16} className="text-muted" />
                        </button>
                      )}
                      {activeIsMine && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveReactionMenuMsgId(null);
                            setInfoModalMsg(activeMsg);
                          }}
                          className="flex w-full items-center justify-between px-4 py-3 hover:bg-surface-alt active:bg-surface-alt"
                        >
                          <span>Message Info</span>
                          <Icon name="info" size={16} className="text-muted" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveReactionMenuMsgId(null);
                          setDeleteModalMsg(activeMsg);
                        }}
                        className="flex w-full items-center justify-between px-4 py-3 text-danger hover:bg-danger/10 active:bg-danger/10"
                      >
                        <span>Delete</span>
                        <Icon name="trash" size={16} />
                      </button>
                    </div>
                  )}
                </motion.div>
              </motion.div>
            );
          })()}
      </AnimatePresence>

      {/* ── WhatsApp Message & Chat Modals ── */}
      <DeleteMessageModal
        message={deleteModalMsg ? { ...deleteModalMsg, body: getPreviewLabel(deleteModalMsg) } : null}
        isMine={deleteModalMsg?.sender_id === me}
        onClose={() => setDeleteModalMsg(null)}
        onDeleteForMe={handleDeleteForMe}
        onDeleteForEveryone={handleDeleteForEveryone}
      />
      <EditMessageModal
        message={editModalMsg ? { ...editModalMsg, body: getDisplayBody(editModalMsg) } : null}
        onClose={() => setEditModalMsg(null)}
        onSave={handleSaveEdit}
      />
      <ForwardShareModal
        message={forwardModalMsg ? { ...forwardModalMsg, body: getPreviewLabel(forwardModalMsg) } : null}
        targets={forwardTargets}
        onClose={() => setForwardModalMsg(null)}
        onForwardToChat={(t, _m) => handleForwardToChat(t, forwardModalMsg!)}
        onShareExternal={(_m) => handleShareExternal(forwardModalMsg!)}
      />
      <MessageInfoModal
        message={infoModalMsg}
        otherLastReadAt={otherLastReadAt}
        onClose={() => setInfoModalMsg(null)}
      />
      <StarredMessagesDrawer
        open={showStarredDrawer}
        messages={starredMessages}
        me={me}
        otherName={otherName}
        onClose={() => setShowStarredDrawer(false)}
        onSelectMessage={scrollToMessage}
      />
      <ClearChatModal
        open={showClearModal}
        onClose={() => setShowClearModal(false)}
        onConfirm={handleClearChat}
      />

      {/* ── Toast Notification Pill ── */}
      <AnimatePresence>
        {(toastMsg || pendingClearAt) && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="pointer-events-auto fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink/90 px-4 py-2 text-[12px] font-bold text-white shadow-lg backdrop-blur-md"
          >
            <span>{pendingClearAt ? 'Chat cleared for you' : toastMsg}</span>
            {pendingClearAt && (
              <button
                type="button"
                onClick={handleUndoClear}
                className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-bold text-white transition hover:bg-white/30"
              >
                Undo
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
