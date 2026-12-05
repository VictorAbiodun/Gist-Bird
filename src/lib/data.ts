import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FINITE_ECONOMY_CUTOFF, getLagosDateString, INITIAL_FREE_PAPERS, type RewardStatus } from '@/lib/rewards';
import { getBirdStats } from '@/lib/bird';
import { getSpot } from '@/lib/campus';
import { allowedDomains } from '@/lib/supabase/env';
import { isSchoolEmailDomain } from '@/lib/schoolEmail';
import type { ProfilePreviewData } from '@/components/ProfilePreviewModal';
import type { AccountType, ChatRow, ChatView, InboxItem, Notice, PaperView, Profile, SentItem, MessageReactionsMap, MessageRepliesMap, ChatMessageMeta } from '@/lib/types';

async function rpc<T>(name: string, args?: Record<string, unknown>, fallback?: T): Promise<T> {
  const { data, error } = await createClient().rpc(name, args);
  if (error) { if (fallback !== undefined) return fallback; throw new Error(error.message); }
  return (data ?? fallback) as T;
}

export const getInbox = cache(async (): Promise<InboxItem[]> => {
  const items = await rpc<InboxItem[]>('get_inbox', undefined, []);
  if (!items || items.length === 0) return items ?? [];

  try {
    const admin = createAdminClient();
    const paperIds = items.map((i) => i.id);
    const { data: papersData } = await admin
      .from('papers')
      .select('id, author_id')
      .in('id', paperIds);

    if (papersData && papersData.length > 0) {
      const authorIds = Array.from(new Set(papersData.map((p) => p.author_id)));
      const uniMap = new Map<string, string>();

      // Fast path: read university directly from profiles (post-0008 migration)
      const { data: profUnis, error: profErr } = await admin
        .from('profiles')
        .select('id, university')
        .in('id', authorIds);

      if (!profErr && profUnis) {
        for (const p of profUnis) {
          if (p.university) uniMap.set(p.id, String(p.university));
        }
      } else {
        // Fallback if 0008 migration hasn't been pushed yet
        const { data: usersData } = await admin.auth.admin.listUsers({ perPage: 1000 });
        for (const u of usersData?.users || []) {
          if (authorIds.includes(u.id) && u.user_metadata?.university) {
            uniMap.set(u.id, String(u.user_metadata.university));
          }
        }
      }

      const paperAuthorMap = new Map(papersData.map((p) => [p.id, p.author_id]));
      return items.map((item) => {
        const authorId = paperAuthorMap.get(item.id);
        const uni = authorId ? uniMap.get(authorId) : undefined;
        return {
          ...item,
          from_university: uni,
        };
      });
    }
  } catch (err) {
    console.warn('Could not enrich inbox with universities:', err);
  }

  return items;
});

export async function getChatReadReceipt(chatId: string, otherId: string): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('notifications')
      .select('read_at')
      .eq('user_id', otherId)
      .eq('kind', 'new_message')
      .filter('data->>chat_id', 'eq', chatId)
      .not('read_at', 'is', null)
      .order('read_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    return data?.read_at ?? null;
  } catch (err) {
    console.warn('Failed to fetch chat read receipt:', err);
    return null;
  }
}

export async function getUserLastSeen(userId: string): Promise<string | null> {
  if (!userId) return null;
  try {
    const admin = createAdminClient();
    const { data: prof, error: profErr } = await admin
      .from('profiles')
      .select('last_seen_at')
      .eq('id', userId)
      .maybeSingle();
    if (!profErr && typeof prof?.last_seen_at === 'string') {
      return prof.last_seen_at;
    }

    const { data } = await admin.auth.admin.getUserById(userId);
    const meta = (data?.user?.user_metadata ?? {}) as Record<string, unknown>;
    if (typeof meta.last_seen_at === 'string') {
      return meta.last_seen_at;
    }
    return data?.user?.last_sign_in_at ?? null;
  } catch {
    return null;
  }
}

export async function getMessageReactions(chatId: string): Promise<MessageReactionsMap> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('notifications')
      .select('user_id, data')
      .eq('kind', 'message_reaction')
      .filter('data->>chat_id', 'eq', chatId);

    const map: MessageReactionsMap = {};
    for (const row of data || []) {
      const d = row.data as Record<string, unknown> | undefined;
      const msgId = Number(d?.message_id);
      const emoji = typeof d?.emoji === 'string' ? d.emoji : '';
      const userId = typeof row.user_id === 'string' ? row.user_id : '';
      if (!msgId || !emoji || !userId) continue;

      if (!map[msgId]) map[msgId] = [];
      const existing = map[msgId].find((r) => r.emoji === emoji);
      if (existing) {
        if (!existing.users.includes(userId)) existing.users.push(userId);
      } else {
        map[msgId].push({ emoji, users: [userId] });
      }
    }
    return map;
  } catch (err) {
    console.warn('Failed to fetch reactions:', err);
    return {};
  }
}

export async function getMessageReplies(chatId: string): Promise<MessageRepliesMap> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('notifications')
      .select('data')
      .eq('kind', 'message_reply')
      .filter('data->>chat_id', 'eq', chatId);

    const map: MessageRepliesMap = {};
    for (const row of data || []) {
      const d = row.data as Record<string, unknown> | undefined;
      const msgId = Number(d?.message_id);
      const replyToId = Number(d?.reply_to_id);
      if (msgId > 0 && replyToId > 0) {
        map[msgId] = replyToId;
      }
    }
    return map;
  } catch (err) {
    console.warn('Failed to fetch message replies:', err);
    return {};
  }
}

export async function getChatMessageMeta(chatId: string, userId: string): Promise<ChatMessageMeta> {
  const empty: ChatMessageMeta = {
    deletedForMeIds: [],
    deletedForAllIds: [],
    editedIds: [],
    starredIds: [],
    pinnedMessageId: null,
    clearedAt: null,
    isMuted: false,
  };

  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('notifications')
      .select('user_id, kind, data, created_at')
      .in('kind', [
        'message_deleted_for_me',
        'message_deleted_for_all',
        'message_edited',
        'message_starred',
        'chat_pinned_message',
        'chat_cleared_at',
        'chat_muted',
      ])
      .filter('data->>chat_id', 'eq', chatId)
      .order('created_at', { ascending: true });

    const deletedForMe = new Set<number>();
    const deletedForAll = new Set<number>();
    const edited = new Set<number>();
    const starred = new Set<number>();
    let pinnedMessageId: number | null = null;
    let clearedAt: string | null = null;
    let isMuted = false;

    for (const row of data || []) {
      const d = (row.data ?? {}) as Record<string, unknown>;
      const msgId = Number(d.message_id);

      if (row.kind === 'message_deleted_for_all' && msgId > 0) {
        deletedForAll.add(msgId);
      } else if (row.kind === 'message_edited' && msgId > 0) {
        edited.add(msgId);
      } else if (row.kind === 'chat_pinned_message') {
        pinnedMessageId = msgId > 0 ? msgId : null;
      } else if (row.user_id === userId) {
        if (row.kind === 'message_deleted_for_me' && msgId > 0) {
          deletedForMe.add(msgId);
        } else if (row.kind === 'message_starred' && msgId > 0) {
          starred.add(msgId);
        } else if (row.kind === 'chat_cleared_at' && typeof d.cleared_at === 'string') {
          clearedAt = d.cleared_at;
        } else if (row.kind === 'chat_muted') {
          isMuted = true;
        }
      }
    }

    return {
      deletedForMeIds: Array.from(deletedForMe),
      deletedForAllIds: Array.from(deletedForAll),
      editedIds: Array.from(edited),
      starredIds: Array.from(starred),
      pinnedMessageId,
      clearedAt,
      isMuted,
    };
  } catch (err) {
    console.warn('Failed to fetch chat message metadata:', err);
    return empty;
  }
}


export const getSent = () => rpc<SentItem[]>('get_sent', undefined, []);
export const getPaper = (id: string) => rpc<PaperView | null>('get_paper', { p_id: id }, null);
export const getChats = cache(async (): Promise<ChatRow[]> => {
  const rows = await rpc<ChatRow[]>('get_chats', undefined, []);
  const seen = new Set<string>();
  return rows.filter((c) => {
    if (seen.has(c.other_id)) return false;
    seen.add(c.other_id);
    return true;
  });
});
export const getChat = (id: string) => rpc<ChatView | null>('get_chat', { p_id: id }, null);
export const getNotifications = cache(async (): Promise<Notice[]> => {
  const list = await rpc<Notice[]>('get_notifications', undefined, []);
  return list.filter((n) => n.kind !== 'daily_reward_claimed');
});

export interface UnreadChatStats {
  total: number;
  byChat: Record<string, number>;
  byFlock: Record<string, number>;
}

const CHAT_RETENTION_MS = 48 * 60 * 60 * 1000;

export const getUnreadChatStats = cache(async (userId?: string | null): Promise<UnreadChatStats> => {
  if (!userId) return { total: 0, byChat: {}, byFlock: {} };
  try {
    const admin = createAdminClient();
    const cutoff = new Date(Date.now() - CHAT_RETENTION_MS).toISOString();
    const { data, count, error } = await admin
      .from('notifications')
      .select('data', { count: 'exact' })
      .eq('user_id', userId)
      .eq('kind', 'new_message')
      .is('read_at', null)
      .gte('created_at', cutoff)
      .limit(1000);

    if (error) {
      console.warn('getUnreadChatStats error:', error);
      return { total: 0, byChat: {}, byFlock: {} };
    }

    const byChat: Record<string, number> = {};
    const byFlock: Record<string, number> = {};
    for (const row of data ?? []) {
      const payload = (row.data ?? {}) as { chat_id?: string; flock_id?: string };
      if (payload.chat_id) {
        byChat[payload.chat_id] = (byChat[payload.chat_id] ?? 0) + 1;
      } else if (payload.flock_id) {
        byFlock[payload.flock_id] = (byFlock[payload.flock_id] ?? 0) + 1;
      }
    }

    return { total: count ?? data?.length ?? 0, byChat, byFlock };
  } catch (err) {
    console.warn('getUnreadChatStats exception:', err);
    return { total: 0, byChat: {}, byFlock: {} };
  }
});
export const getBlocks = () => rpc<{ id: string; name: string; scarf: Profile['scarf']; avatar?: string }[]>('get_blocks', undefined, []);

export async function getRewardStatus(): Promise<RewardStatus> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return {
      papersLeft: 0,
      coins: 0,
      streak: 0,
      currentDay: 1,
      canClaimToday: false,
      todayClaimedDay: null,
      lastRewardDay: null,
    };
  }

  const admin = createAdminClient();
  const [{ count: sentCount }, { data: rewardRows }] = await Promise.all([
    admin
      .from('papers')
      .select('id', { count: 'exact', head: true })
      .eq('author_id', user.id)
      .gte('sent_at', FINITE_ECONOMY_CUTOFF),
    admin
      .from('notifications')
      .select('data, created_at')
      .eq('user_id', user.id)
      .eq('kind', 'daily_reward_claimed')
      .order('created_at', { ascending: false }),
  ]);

  const rows = (rewardRows ?? []) as Array<{
    data?: {
      day?: number;
      streak?: number;
      reward_day?: string;
      papers_awarded?: number;
      coins_awarded?: number;
    };
  }>;

  let totalRewardPapers = 0;
  let totalRewardCoins = 0;
  for (const row of rows) {
    totalRewardPapers += Number(row.data?.papers_awarded ?? 0);
    totalRewardCoins += Number(row.data?.coins_awarded ?? 0);
  }

  const papersBalance = Math.max(0, INITIAL_FREE_PAPERS + totalRewardPapers - (sentCount ?? 0));

  const today = getLagosDateString();
  const yesterday = getLagosDateString(new Date(Date.now() - 86400000));

  const latest = rows[0]?.data;
  const lastRewardDay = latest?.reward_day ?? null;
  const lastStreak = Number(latest?.streak ?? 0);

  let streak = 0;
  let canClaimToday = true;
  let todayClaimedDay: number | null = null;
  let currentDay = 1;

  if (lastRewardDay === today) {
    canClaimToday = false;
    streak = Math.max(1, lastStreak);
    todayClaimedDay = Number(latest?.day ?? ((streak - 1) % 20) + 1);
    currentDay = todayClaimedDay;
  } else if (lastRewardDay === yesterday) {
    canClaimToday = true;
    streak = lastStreak;
    currentDay = (streak % 20) + 1;
  } else {
    canClaimToday = true;
    streak = 0;
    currentDay = 1;
  }

  return {
    papersLeft: papersBalance,
    coins: totalRewardCoins,
    streak,
    currentDay,
    canClaimToday,
    todayClaimedDay,
    lastRewardDay,
  };
}

export async function papersLeft(): Promise<number> {
  const status = await getRewardStatus();
  return status.papersLeft;
}

export const getProfile = cache(async (): Promise<Profile | null> => {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase.from('profiles')
    .select('id, display_name, name_mode, scarf, avatar, bird_name, interests, favourite_spot, starter_prompt, status, paused_until, created_at, papers_used, university, user_tag, photo_url, account_type, school_verified, verified_school_email')
    .eq('id', user.id).maybeSingle();

  let row: Record<string, unknown> | null = data as Record<string, unknown> | null;
  if (error || !row) {
    const fallback = await supabase.from('profiles')
      .select('id, display_name, name_mode, scarf, avatar, bird_name, interests, favourite_spot, starter_prompt, status, paused_until, created_at, papers_used')
      .eq('id', user.id).maybeSingle();
    row = fallback.data as Record<string, unknown> | null;
  }
  if (!row) return null;

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const accountType = (
    row.account_type === 'graduate' || row.account_type === 'general'
      ? row.account_type
      : meta.account_type === 'graduate' || meta.account_type === 'general'
      ? meta.account_type
      : 'student'
  ) as AccountType;

  const emailIsSchool = user.email ? isSchoolEmailDomain(user.email, allowedDomains()) : false;
  let schoolVerified =
    accountType !== 'general' &&
    (Boolean(row.school_verified) || Boolean(meta.school_verified) || emailIsSchool);

  // If the user just confirmed a school email change via Supabase Auth, sync school_verified=true
  if (accountType !== 'general' && emailIsSchool && !row.school_verified) {
    schoolVerified = true;
    const admin = createAdminClient();
    admin
      .from('profiles')
      .update({ school_verified: true, verified_school_email: user.email })
      .eq('id', user.id)
      .then(() => {}, () => {});
  }

  return {
    ...(row as unknown as Profile),
    user_tag: typeof row.user_tag === 'string' ? row.user_tag : typeof meta.user_tag === 'string' ? meta.user_tag : undefined,
    university: accountType === 'general' ? undefined : (typeof row.university === 'string' ? row.university : typeof meta.university === 'string' ? meta.university : undefined),
    country: typeof meta.country === 'string' ? meta.country : undefined,
    age: typeof meta.age === 'string' ? meta.age : undefined,
    gender: typeof meta.gender === 'string' ? meta.gender : undefined,
    photo_url: typeof row.photo_url === 'string' ? row.photo_url : typeof meta.photo_url === 'string' ? meta.photo_url : undefined,
    account_type: accountType,
    school_verified: schoolVerified,
    verified_school_email: typeof row.verified_school_email === 'string' ? row.verified_school_email : (emailIsSchool ? user.email : undefined),
  };
});

export async function getFriendProfilePreview(userId: string): Promise<ProfilePreviewData | null> {
  if (!userId) return null;
  try {
    const admin = createAdminClient();
      const [{ data: profileRow }, { data: authData }, { count: papersSentCount }, { data: rewardRow }] =
      await Promise.all([
        admin
          .from('profiles')
          .select('id, display_name, scarf, avatar, bird_name, interests, favourite_spot, starter_prompt, created_at, university, user_tag, photo_url, account_type, school_verified')
          .eq('id', userId)
          .maybeSingle(),
        admin.auth.admin.getUserById(userId),
        admin
          .from('papers')
          .select('id', { count: 'exact', head: true })
          .eq('author_id', userId),
        admin
          .from('notifications')
          .select('data')
          .eq('user_id', userId)
          .eq('kind', 'daily_reward_claimed')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    if (!profileRow) return null;

    const pRow = profileRow as Record<string, unknown>;
    const meta = (authData?.user?.user_metadata ?? {}) as Record<string, unknown>;
    const accountType = (
      pRow.account_type === 'graduate' || pRow.account_type === 'general'
        ? pRow.account_type
        : meta.account_type === 'graduate' || meta.account_type === 'general'
        ? meta.account_type
        : 'student'
    ) as AccountType;
    const schoolVerified =
      accountType !== 'general' &&
      (Boolean(pRow.school_verified) || Boolean(meta.school_verified));

    const sentCount = papersSentCount ?? 0;
    const birdStats = getBirdStats(profileRow.created_at, sentCount, profileRow.bird_name);
    const rewardData = (rewardRow?.data ?? {}) as { streak?: number };
    const streak = Number(rewardData.streak ?? 0);
    const resolvedUni =
      typeof pRow.university === 'string'
        ? pRow.university
        : typeof meta.university === 'string'
        ? meta.university
        : undefined;

    return {
      userId,
      displayName: profileRow.display_name,
      userTag:
        typeof pRow.user_tag === 'string'
          ? pRow.user_tag
          : typeof meta.user_tag === 'string'
          ? meta.user_tag
          : undefined,
      avatar: profileRow.avatar ?? '/avatars/avatar-01.svg',
      photoUrl:
        typeof pRow.photo_url === 'string'
          ? pRow.photo_url
          : typeof meta.photo_url === 'string'
          ? meta.photo_url
          : undefined,
      scarf: profileRow.scarf as Profile['scarf'],
      university: schoolVerified ? resolvedUni : undefined,
      accountType,
      schoolVerified,
      country: typeof meta.country === 'string' ? meta.country : undefined,
      age: typeof meta.age === 'string' ? meta.age : undefined,
      gender: typeof meta.gender === 'string' ? meta.gender : undefined,
      bio: profileRow.starter_prompt,
      interests: Array.isArray(profileRow.interests) ? profileRow.interests : [],
      spotName: getSpot(profileRow.favourite_spot)?.name ?? 'Campus',
      xp: birdStats.xp,
      streak,
      papersSent: sentCount,
      isOwnProfile: false,
    };
  } catch (err) {
    console.warn('Failed to fetch friend profile preview:', err);
    return null;
  }
}

