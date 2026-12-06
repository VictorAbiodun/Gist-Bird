'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { Avatar, Button, Notice, inputCls } from './ui';
import { Icon } from './Icon';
import { VerifiedBadge } from './VerifiedBadge';
import { VoiceNoteBubble } from './VoiceNoteBubble';
import { ProfilePreviewModal, type ProfilePreviewData } from './ProfilePreviewModal';
import { useOnlineUserIds } from '@/lib/presenceStore';
import { formatDateDivider, formatMessageTime } from '@/lib/date';
import { hasContactInfo } from '@/lib/contentFilter';
import { encodeVoicePayload, formatVoiceDuration, parseVoicePayload } from '@/lib/e2ee';
import { openPermissionsModal } from '@/lib/permissions';
import { playReceiveSound, playSendSound } from '@/lib/sounds';
import { fetchFriendProfilePreview } from '@/app/actions/profilePreview';
import { searchUsersByUsername } from '@/app/actions/directChat';
import {
  addFlockMembers,
  leaveFlock,
  markFlockRead,
  renameFlock,
  sendFlockMessage,
} from '@/app/actions/flocks';
import {
  SCARF_HEX,
  type FlockDetail,
  type FlockMember,
  type FlockMessage,
  type UserSearchResult,
} from '@/lib/types';

export function FlockThread({ detail }: { detail: FlockDetail }) {
  const router = useRouter();
  const [flockName, setFlockName] = useState(detail.name);
  const [flockDesc, setFlockDesc] = useState(detail.description ?? '');
  const [members, setMembers] = useState<FlockMember[]>(detail.members);
  const [messages, setMessages] = useState<FlockMessage[]>(detail.messages);
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [toast, setToast] = useState<string | null>(null);
  const [viewport, setViewport] = useState<{ height: number; top: number } | null>(null);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [showInfo, setShowInfo] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(detail.name);
  const [draftDesc, setDraftDesc] = useState(detail.description ?? '');
  const [savingMeta, setSavingMeta] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [addResults, setAddResults] = useState<UserSearchResult[]>([]);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<ProfilePreviewData | null>(null);
  const tempIdRef = useRef(-1);

  // Voice Note recording state
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recLevels, setRecLevels] = useState<number[]>(() => Array(18).fill(0.25));
  const [uploadingVoice, setUploadingVoice] = useState(false);

  const onlineUsers = useOnlineUserIds();
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>['channel']> | null>(null);
  const lastTypingSentRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recPeaksRef = useRef<number[]>([]);
  const recStartedAtRef = useRef<number>(0);
  const recCancelledRef = useRef<boolean>(false);
  const recAudioCtxRef = useRef<AudioContext | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const memberMap = useMemo(() => {
    const map = new Map<string, FlockMember>();
    for (const m of members) map.set(m.user_id, m);
    return map;
  }, [members]);

  const meMember = memberMap.get(detail.me);

  const onlineCount = useMemo(
    () => members.filter((m) => m.user_id === detail.me || onlineUsers.has(m.user_id)).length,
    [members, detail.me, onlineUsers]
  );

  // Visual viewport sync for iOS/Android virtual keyboards without fighting native scroll/focus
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

  // Scroll to latest on mount
  useEffect(() => {
    scrollMessagesToBottom(false);
    markFlockRead(detail.id)
      .then(() => {
        window.dispatchEvent(new Event('gistbird:unread-sync'));
      })
      .catch(() => {});
  }, [detail.id, scrollMessagesToBottom]);

  // Live Realtime messages & typing indicators
  useEffect(() => {
    const supabase = createClient();
    const syncLatestFlockMessages = async () => {
      try {
        const cutoffIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
        const { data } = await supabase
          .from('flock_messages')
          .select('*')
          .eq('flock_id', detail.id)
          .gte('created_at', cutoffIso)
          .order('id', { ascending: false })
          .limit(250);
        if (!data) return;
        const fresh = (data as FlockMessage[]).slice().reverse();
        const freshIds = new Set(fresh.map((m) => m.id));
        const freshMineBodies = new Set(fresh.filter((m) => m.sender_id === detail.me).map((m) => m.body));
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
      .channel(`flock:${detail.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'flock_messages',
          filter: `flock_id=eq.${detail.id}`,
        },
        (payload) => {
          const msg = payload.new as FlockMessage;
          setMessages((prev) => {
            if (prev.some((x) => x.id === msg.id)) return prev;
            if (msg.sender_id === detail.me) {
              const tempIdx = prev.findIndex((x) => x.id < 0 && x.body === msg.body);
              if (tempIdx !== -1) {
                const copy = [...prev];
                copy[tempIdx] = msg;
                return copy;
              }
            }
            return [...prev, msg];
          });
          if (msg.sender_id !== detail.me) {
            playReceiveSound();
            markFlockRead(detail.id)
              .then(() => {
                window.dispatchEvent(new Event('gistbird:unread-sync'));
              })
              .catch(() => {});
          }
          setTimeout(() => scrollMessagesToBottom(true), 40);
        }
      )
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const uid = payload?.userId as string | undefined;
        const name = payload?.name as string | undefined;
        const isTyping = Boolean(payload?.isTyping);
        if (!uid || uid === detail.me || !name) return;
        setTypingUsers((prev) => {
          const next = { ...prev };
          if (isTyping) next[uid] = name;
          else delete next[uid];
          return next;
        });
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void syncLatestFlockMessages();
        }
      });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncLatestFlockMessages();
        markFlockRead(detail.id)
          .then(() => window.dispatchEvent(new Event('gistbird:unread-sync')))
          .catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    channelRef.current = ch;
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      channelRef.current = null;
      supabase.removeChannel(ch);
    };
  }, [detail.id, detail.me, scrollMessagesToBottom]);

  // Member add search
  useEffect(() => {
    const clean = addQuery.trim().replace(/^@+/, '');
    if (!clean || !showInfo) {
      setAddResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await searchUsersByUsername(clean);
      if (!cancelled) {
        const existingSet = new Set(members.map((m) => m.user_id));
        setAddResults(res.filter((u) => !existingSet.has(u.id)));
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [addQuery, showInfo, members]);

  const broadcastTyping = (isTyping: boolean) => {
    channelRef.current
      ?.send({
        type: 'broadcast',
        event: 'typing',
        payload: {
          userId: detail.me,
          name: meMember?.display_name ?? 'Someone',
          isTyping,
        },
      })
      .catch(() => {});
  };

  const handleTextChange = (val: string) => {
    setText(val);
    const el = inputRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    }
    const now = Date.now();
    if (val.trim()) {
      if (now - lastTypingSentRef.current > 1200) {
        lastTypingSentRef.current = now;
        broadcastTyping(true);
      }
    } else {
      broadcastTyping(false);
    }
  };

  const blockedContact = useMemo(() => hasContactInfo(text), [text]);

  async function send(body = text, options?: { skipContactCheck?: boolean }) {
    const trimmed = body.trim();
    if (!trimmed) return;
    if (!options?.skipContactCheck && hasContactInfo(trimmed)) return;
    setError(undefined);

    tempIdRef.current -= 1;
    const tempId = tempIdRef.current;
    const optimistic: FlockMessage = {
      id: tempId,
      flock_id: detail.id,
      sender_id: detail.me,
      body: trimmed,
      created_at: new Date().toISOString(),
    };

    broadcastTyping(false);
    setMessages((prev) => [...prev, optimistic]);
    if (body === text) {
      setText('');
      if (inputRef.current) inputRef.current.style.height = 'auto';
    }
    setTimeout(() => scrollMessagesToBottom(true), 30);

    try {
      const res = await sendFlockMessage({ flockId: detail.id, body: trimmed });
      if (res.error) {
        setMessages((prev) => prev.filter((x) => x.id !== tempId));
        if (body === text) setText(trimmed);
        setError(res.error);
        return;
      }
      if (res.messageId) {
        setMessages((prev) => {
          if (prev.some((x) => x.id === res.messageId)) {
            return prev.filter((x) => x.id !== tempId);
          }
          return prev.map((x) => (x.id === tempId ? { ...x, id: res.messageId! } : x));
        });
      }
      playSendSound();
    } catch {
      setMessages((prev) => prev.filter((x) => x.id !== tempId));
      if (body === text) setText(trimmed);
      setError('Could not send message. Please try again.');
    }
  }

  const sendRef = useRef(send);
  sendRef.current = send;

  const cleanupRecording = useCallback(() => {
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
    return () => cleanupRecording();
  }, [cleanupRecording]);

  const finishVoiceUpload = useCallback(
    async (chunks: Blob[], mimeType: string) => {
      const elapsedMs = Date.now() - recStartedAtRef.current;
      if (elapsedMs < 1000) {
        showToast('Record at least 1 second');
        return;
      }
      const elapsedSec = Math.min(300, Math.max(1, Math.round(elapsedMs / 1000)));
      const rawBlob = new Blob(chunks, { type: mimeType || 'audio/webm' });
      if (rawBlob.size === 0) {
        setError('Voice note could not be captured.');
        return;
      }

      setUploadingVoice(true);
      try {
        const fd = new FormData();
        fd.append('chatId', detail.id);
        fd.append('file', rawBlob, 'voice.enc');
        const uploadResp = await fetch('/api/voice-notes/upload', { method: 'POST', body: fd });
        const json = (await uploadResp.json().catch(() => ({}))) as { path?: string; error?: string };
        if (!uploadResp.ok || !json.path) {
          setError(json.error || 'Could not send voice note.');
          return;
        }

        const samples = recPeaksRef.current;
        const peaks: number[] = [];
        for (let i = 0; i < 24; i++) {
          const s = Math.floor((i * samples.length) / 24);
          const e = Math.max(s + 1, Math.floor(((i + 1) * samples.length) / 24));
          let max = 0.25;
          for (let j = s; j < e && j < samples.length; j++) {
            if (samples[j] > max) max = samples[j];
          }
          peaks.push(Number(Math.min(1, Math.max(0.2, max)).toFixed(2)));
        }

        const payload = encodeVoicePayload({
          path: json.path,
          mime: mimeType || 'audio/webm',
          durationSec: elapsedSec,
          peaks,
          encrypted: false,
        });
        await sendRef.current(payload, { skipContactCheck: true });
      } catch {
        setError('Could not send voice note.');
      } finally {
        setUploadingVoice(false);
      }
    },
    [detail.id, showToast]
  );

  const startRecording = async () => {
    if (recording || uploadingVoice) return;
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.mediaDevices?.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      openPermissionsModal({
        focus: 'microphone',
        reason: 'Microphone access is needed to record voice notes.',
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
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
        // Optional meter
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const chunks = [...recChunksRef.current];
        const actualMime = recorder.mimeType || mimeType || 'audio/webm';
        const cancelled = recCancelledRef.current;
        cleanupRecording();
        setRecording(false);
        if (!cancelled && chunks.length > 0) {
          finishVoiceUpload(chunks, actualMime);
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
      cleanupRecording();
      setRecording(false);
      openPermissionsModal({
        focus: 'microphone',
        reason: 'Allow microphone access to record voice notes.',
      });
      setError('Microphone permission is required for voice notes.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      recCancelledRef.current = false;
      mediaRecorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    recCancelledRef.current = true;
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecording();
      setRecording(false);
    }
  };

  const openSenderPreview = async (userId: string) => {
    const member = memberMap.get(userId);
    if (member) {
      setPreviewData({
        userId: member.user_id,
        displayName: member.display_name,
        userTag: member.user_tag ?? undefined,
        avatar: member.avatar ?? '/avatars/avatar-01.svg',
        photoUrl: member.photo_url ?? undefined,
        scarf: member.scarf,
        accountType: member.account_type,
        schoolVerified: member.school_verified,
        interests: [],
        isOwnProfile: userId === detail.me,
      });
    }
    const full = await fetchFriendProfilePreview(userId);
    if (full) {
      setPreviewData({ ...full, isOwnProfile: userId === detail.me });
    }
  };

  const handleAddMember = async (u: UserSearchResult) => {
    if (addingId) return;
    setAddingId(u.id);
    try {
      const res = await addFlockMembers({ flockId: detail.id, userIds: [u.id] });
      if (res.error) {
        showToast(res.error);
        return;
      }
      setMembers((prev) => [
        ...prev,
        {
          user_id: u.id,
          display_name: u.display_name,
          user_tag: u.user_tag,
          avatar: u.avatar,
          photo_url: u.photo_url,
          scarf: u.scarf,
          role: 'member',
          account_type: u.account_type,
          school_verified: u.school_verified,
        },
      ]);
      setAddResults((prev) => prev.filter((x) => x.id !== u.id));
      showToast(`Added ${u.display_name}`);
    } finally {
      setAddingId(null);
    }
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingMeta) return;
    setSavingMeta(true);
    try {
      const res = await renameFlock({
        flockId: detail.id,
        name: draftName,
        description: draftDesc,
      });
      if (res.error) {
        showToast(res.error);
        return;
      }
      setFlockName(draftName.trim());
      setFlockDesc(draftDesc.trim());
      setEditingName(false);
      showToast('Flock updated');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleLeave = async () => {
    setLeaving(true);
    const res = await leaveFlock(detail.id);
    if (res.error) {
      setLeaving(false);
      showToast(res.error);
      return;
    }
    router.push('/chats');
    router.refresh();
  };

  const typingNames = Object.values(typingUsers);

  const handleInputFocus = () => {
    setTimeout(() => {
      scrollMessagesToBottom(false);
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
      {/* Header */}
      <header className="relative z-40 flex h-[58px] shrink-0 items-center justify-between border-b border-line bg-surface/95 px-3 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/chats"
            aria-label="Back to chats"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition active:scale-95"
          >
            <Icon name="back" size={20} />
          </Link>

          <button
            type="button"
            onClick={() => setShowInfo(true)}
            className="flex min-w-0 items-center gap-2.5 text-left transition active:opacity-80"
          >
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-2xs"
              style={{ background: SCARF_HEX[detail.scarf] }}
            >
              <Icon name="bird" size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate font-display text-[15px] font-bold leading-5 text-ink">
                  {flockName}
                </h1>
                <span className="shrink-0 rounded-full bg-surface-alt px-2 py-0.5 text-[10px] font-bold text-primary">
                  Flock
                </span>
              </div>
              <p className="text-[11px] font-semibold text-muted">
                {typingNames.length > 0
                  ? `${typingNames[0]} is pecking…`
                  : `${members.length} members · ${onlineCount} online`}
              </p>
            </div>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowInfo(true)}
          aria-label="Flock info and members"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition hover:bg-surface-alt active:scale-95"
        >
          <span className="text-[16px] font-bold leading-none">⋮</span>
        </button>
      </header>

      {/* Message Stream */}
      <div ref={messagesContainerRef} className="flex-1 overflow-y-auto px-4 py-3 overscroll-y-contain">
        <div className="mx-auto mb-3 flex max-w-[90%] flex-col items-center gap-1 rounded-card border border-line/70 bg-surface/70 px-4 py-3.5 text-center">
          <div
            className="flex h-11 w-11 items-center justify-center rounded-full text-white shadow-xs"
            style={{ background: SCARF_HEX[detail.scarf] }}
          >
            <Icon name="bird" size={22} />
          </div>
          <p className="font-display text-[16px] font-bold text-ink">{flockName}</p>
          {flockDesc && <p className="text-[12.5px] text-muted">{flockDesc}</p>}
          <p className="text-[11.5px] font-semibold text-muted">
            {members.length} {members.length === 1 ? 'member' : 'members'} in this Flock
          </p>
        </div>

        <div className="mx-auto mb-3 flex justify-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line/70 bg-surface/80 px-3 py-1 text-[11px] font-semibold text-muted">
            <Icon name="clock" size={12} />
            <span>Flock messages auto-clear every 48h</span>
          </span>
        </div>

        {messages.map((m, index) => {
          const isMine = m.sender_id === detail.me;
          const prev = index > 0 ? messages[index - 1] : null;
          const prevDate = prev ? formatDateDivider(prev.created_at) : null;
          const currDate = formatDateDivider(m.created_at);
          const showDate = index === 0 || prevDate !== currDate;
          const sameSenderPrev =
            Boolean(prev) &&
            !showDate &&
            prev!.sender_id === m.sender_id &&
            Math.abs(new Date(m.created_at).getTime() - new Date(prev!.created_at).getTime()) <= 120_000;
          const sender = memberMap.get(m.sender_id);
          const voicePayload = parseVoicePayload(m.body);

          return (
            <div key={m.id} className={sameSenderPrev ? 'mt-0.5' : 'mt-2.5'}>
              {showDate && currDate && (
                <div className="my-2.5 flex justify-center">
                  <span className="rounded-full border border-line/60 bg-surface/90 px-3 py-0.5 text-[11px] font-semibold text-muted">
                    {currDate}
                  </span>
                </div>
              )}

              <div className={`flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'}`}>
                {!isMine && (
                  <div className="w-7 shrink-0">
                    {!sameSenderPrev && (
                      <button
                        type="button"
                        onClick={() => openSenderPreview(m.sender_id)}
                        className="block rounded-full transition active:scale-95"
                      >
                        <Avatar
                          name={sender?.display_name ?? 'Bird'}
                          scarf={sender?.scarf}
                          avatar={sender?.photo_url || sender?.avatar}
                          size={28}
                        />
                      </button>
                    )}
                  </div>
                )}

                <div
                  className={`max-w-[78%] rounded-[18px] px-3.5 py-2 text-[15px] leading-relaxed shadow-xs ${
                    isMine
                      ? 'rounded-br-[4px] bg-primary text-on-primary font-medium'
                      : 'rounded-bl-[4px] border border-line bg-surface text-ink'
                  }`}
                >
                  {!isMine && !sameSenderPrev && (
                    <button
                      type="button"
                      onClick={() => openSenderPreview(m.sender_id)}
                      className="mb-0.5 flex items-center gap-1 text-left text-[11px] font-bold text-primary hover:underline"
                    >
                      <span>{sender?.display_name ?? 'Campus Bird'}</span>
                      <VerifiedBadge
                        accountType={sender?.account_type}
                        verified={sender?.school_verified}
                        size={11}
                      />
                    </button>
                  )}

                  {voicePayload ? (
                    <VoiceNoteBubble
                      chatId={detail.id}
                      payload={voicePayload}
                      chatKey={null}
                      isMine={isMine}
                    />
                  ) : (
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  )}

                  <p
                    className={`mt-0.5 text-right text-[10px] leading-none ${
                      isMine ? 'text-white/80' : 'text-muted'
                    }`}
                  >
                    {formatMessageTime(m.created_at)}
                  </p>
                </div>
              </div>
            </div>
          );
        })}

        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-line bg-surface px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        {blockedContact && (
          <div className="mb-2">
            <Notice tone="gentle" title="Keep personal info private">
              Share phone numbers, emails, or external handles in Direct Chats once unlocked.
            </Notice>
          </div>
        )}
        {error && !blockedContact && (
          <div className="mb-2 space-y-1">
            <Notice tone="err" title="Message not sent">{error}</Notice>
            {/microphone|permission/i.test(error) && (
              <button
                type="button"
                onClick={() =>
                  openPermissionsModal({
                    focus: 'microphone',
                    reason: 'Allow microphone access to record voice notes.',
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
              onClick={cancelRecording}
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
              onClick={stopRecording}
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
                const isTouch =
                  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
                if (e.key === 'Enter' && !e.shiftKey && !isTouch) {
                  e.preventDefault();
                  send();
                }
              }}
              maxLength={50000}
              inputMode="text"
              placeholder={uploadingVoice ? 'Sending voice note…' : `Message ${flockName}…`}
              className="max-h-[140px] min-h-[46px] min-w-0 flex-1 resize-none overflow-y-auto select-text touch-manipulation rounded-[22px] border-[1.5px] border-line bg-bg px-4 py-2.5 text-[16px] leading-[22px] text-ink placeholder:text-muted focus:border-primary focus:bg-surface focus:outline-none transition"
            />
            {text.trim() ? (
              <button
                type="submit"
                aria-label="Send"
                disabled={uploadingVoice || blockedContact}
                className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-primary text-on-primary active:scale-95 disabled:bg-line disabled:text-muted transition"
              >
                <Icon name="sent" size={20} />
              </button>
            ) : (
              <button
                type="button"
                aria-label="Record voice note"
                disabled={uploadingVoice}
                onClick={startRecording}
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

      {/* Flock Info & Member Sheet */}
      <AnimatePresence>
        {showInfo && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowInfo(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-xs sm:items-center sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[88dvh] w-full max-w-[440px] flex-col overflow-hidden rounded-t-[26px] border-t border-line bg-surface shadow-2xl sm:rounded-[26px] sm:border"
            >
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <h2 className="font-display text-[18px] font-extrabold text-ink">Flock Info</h2>
                <button
                  type="button"
                  onClick={() => setShowInfo(false)}
                  aria-label="Close"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-surface-alt hover:text-ink"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
                {/* Admin rename */}
                {detail.my_role === 'admin' && !editingName && (
                  <div className="flex items-center justify-between gap-2 rounded-card border border-line bg-bg/60 p-3.5">
                    <div className="min-w-0">
                      <p className="truncate font-display text-[16px] font-bold text-ink">
                        {flockName}
                      </p>
                      {flockDesc && <p className="truncate text-[12.5px] text-muted">{flockDesc}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftName(flockName);
                        setDraftDesc(flockDesc);
                        setEditingName(true);
                      }}
                      className="shrink-0 rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-bold text-primary"
                    >
                      Edit
                    </button>
                  </div>
                )}

                {editingName && (
                  <form onSubmit={handleSaveMeta} className="space-y-2.5 rounded-card border border-line bg-bg/60 p-3.5">
                    <input
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      maxLength={48}
                      required
                      placeholder="Flock name"
                      className={`${inputCls()} h-[44px]`}
                    />
                    <input
                      value={draftDesc}
                      onChange={(e) => setDraftDesc(e.target.value)}
                      maxLength={160}
                      placeholder="Short description"
                      className={`${inputCls()} h-[40px] text-[13.5px]`}
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setEditingName(false)}
                        className="flex-1 min-h-[40px]"
                      >
                        Cancel
                      </Button>
                      <Button type="submit" disabled={savingMeta} className="flex-1 min-h-[40px]">
                        {savingMeta ? 'Saving…' : 'Save'}
                      </Button>
                    </div>
                  </form>
                )}

                {/* Add member by @username */}
                {members.length < 50 && (
                  <div className="space-y-2">
                    <p className="text-[12px] font-bold uppercase tracking-wider text-muted">
                      Add people to Flock
                    </p>
                    <input
                      type="search"
                      value={addQuery}
                      onChange={(e) => setAddQuery(e.target.value)}
                      autoCapitalize="none"
                      autoCorrect="off"
                      placeholder="Search @username to invite…"
                      className={`${inputCls()} h-[42px] text-[14px]`}
                    />
                    {addResults.length > 0 && (
                      <ul className="space-y-1 rounded-2xl border border-line bg-bg/50 p-1.5">
                        {addResults.map((u) => (
                          <li key={u.id} className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5">
                            <Avatar
                              name={u.display_name}
                              scarf={u.scarf}
                              avatar={u.photo_url || u.avatar}
                              size={34}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-display text-[13.5px] font-bold text-ink">
                                {u.display_name}
                              </p>
                              {u.user_tag && (
                                <p className="truncate text-[11px] text-muted">@{u.user_tag}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={addingId === u.id}
                              onClick={() => handleAddMember(u)}
                              className="rounded-full bg-primary px-3 py-1 text-[11.5px] font-bold text-on-primary active:scale-95"
                            >
                              {addingId === u.id ? 'Adding…' : 'Add'}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Member list */}
                <div className="space-y-2">
                  <p className="text-[12px] font-bold uppercase tracking-wider text-muted">
                    Members ({members.length})
                  </p>
                  <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-bg/40">
                    {members.map((m) => {
                      const online = m.user_id === detail.me || onlineUsers.has(m.user_id);
                      return (
                        <li key={m.user_id}>
                          <button
                            type="button"
                            onClick={() => openSenderPreview(m.user_id)}
                            className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-surface-alt/40"
                          >
                            <div className="relative">
                              <Avatar
                                name={m.display_name}
                                scarf={m.scarf}
                                avatar={m.photo_url || m.avatar}
                                size={38}
                              />
                              {online && (
                                <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-[#25D366] ring-2 ring-surface" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-display text-[14px] font-bold text-ink">
                                  {m.user_id === detail.me ? `${m.display_name} (You)` : m.display_name}
                                </span>
                                <VerifiedBadge
                                  accountType={m.account_type}
                                  verified={m.school_verified}
                                  size={13}
                                />
                              </div>
                              {m.user_tag && (
                                <p className="truncate text-[12px] text-muted">@{m.user_tag}</p>
                              )}
                            </div>
                            {m.role === 'admin' && (
                              <span className="rounded-full bg-surface-alt px-2 py-0.5 text-[10.5px] font-bold text-primary">
                                Admin
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {/* Leave Flock */}
                <Button
                  variant="danger"
                  disabled={leaving}
                  onClick={handleLeave}
                  className="w-full"
                >
                  {leaving ? 'Leaving Flock…' : 'Leave Flock'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {previewData && (
        <ProfilePreviewModal
          open={Boolean(previewData)}
          onClose={() => setPreviewData(null)}
          data={previewData}
        />
      )}

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink/90 px-4 py-2 text-[12px] font-bold text-bg shadow-lg"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
