import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeUniText } from '@/lib/universities';
import type { AccountType, FeedAuthor, FeedPost, FeedQuotedPost, FeedScope, Scarf } from '@/lib/types';

interface RawPostRow {
  id: string;
  author_id: string;
  body: string;
  university: string | null;
  reply_to_id: string | null;
  quote_of_id: string | null;
  created_at: string;
}

const AUTHOR_ONLY_POST_IDS = new Set<string>([
  '0c10bbe2-2097-4f92-906e-ea26b332d4f5',
]);

function isPostVisibleToUser(post: Pick<RawPostRow, 'id' | 'author_id'>, userId: string): boolean {
  if (AUTHOR_ONLY_POST_IDS.has(post.id)) {
    return post.author_id === userId;
  }
  return true;
}

async function hydratePosts(
  rows: RawPostRow[],
  currentUserId: string
): Promise<FeedPost[]> {
  if (rows.length === 0) return [];
  const admin = createAdminClient();

  const postIds = rows.map((r) => r.id);
  const quoteIds = Array.from(
    new Set(rows.map((r) => r.quote_of_id).filter((id): id is string => Boolean(id)))
  );
  const allPostIds = Array.from(new Set([...postIds, ...quoteIds]));

  const [
    { data: quotedRows },
    { data: likesRows },
    { data: repostsRows },
    { data: bookmarksRows },
    { data: repliesRows },
  ] = await Promise.all([
    quoteIds.length > 0
      ? admin
          .from('feed_posts')
          .select('id, author_id, body, university, reply_to_id, quote_of_id, created_at')
          .in('id', quoteIds)
      : Promise.resolve({ data: [] as RawPostRow[] }),
    admin.from('feed_likes').select('post_id, user_id').in('post_id', allPostIds),
    admin.from('feed_reposts').select('post_id, user_id').in('post_id', allPostIds),
    admin
      .from('feed_bookmarks')
      .select('post_id')
      .eq('user_id', currentUserId)
      .in('post_id', postIds),
    admin
      .from('feed_posts')
      .select('id, reply_to_id')
      .in('reply_to_id', postIds),
  ]);

  const quotedMap = new Map<string, RawPostRow>();
  for (const q of (quotedRows ?? []) as RawPostRow[]) {
    if (isPostVisibleToUser(q, currentUserId)) {
      quotedMap.set(q.id, q);
    }
  }

  const authorIds = Array.from(
    new Set([
      ...rows.map((r) => r.author_id),
      ...Array.from(quotedMap.values()).map((q) => q.author_id),
    ])
  );

  const authorMap = new Map<string, FeedAuthor>();
  const { data: richProfiles, error: richErr } = await admin
    .from('profiles')
    .select('id, display_name, scarf, avatar, university, user_tag, photo_url, account_type, school_verified')
    .in('id', authorIds);

  if (!richErr && richProfiles) {
    for (const p of richProfiles) {
      const accountType = (
        p.account_type === 'graduate' || p.account_type === 'general'
          ? p.account_type
          : 'student'
      ) as AccountType;
      const verified = accountType !== 'general' && Boolean(p.school_verified);
      authorMap.set(p.id, {
        id: p.id,
        display_name: p.display_name,
        scarf: p.scarf as Scarf,
        avatar: p.avatar,
        user_tag: typeof p.user_tag === 'string' ? p.user_tag : undefined,
        photo_url: typeof p.photo_url === 'string' ? p.photo_url : undefined,
        university: verified && typeof p.university === 'string' ? p.university : undefined,
        account_type: accountType,
        school_verified: verified,
      });
    }
  } else {
    // Fallback if 0008 migration hasn't been pushed yet
    const [{ data: profilesData }, { data: authUsersData }] = await Promise.all([
      admin
        .from('profiles')
        .select('id, display_name, scarf, avatar')
        .in('id', authorIds),
      admin.auth.admin.listUsers({ perPage: 1000 }),
    ]);

    const metaMap = new Map<string, Record<string, unknown>>();
    for (const u of authUsersData?.users ?? []) {
      if (authorIds.includes(u.id)) {
        metaMap.set(u.id, (u.user_metadata ?? {}) as Record<string, unknown>);
      }
    }

    for (const p of profilesData ?? []) {
      const meta = metaMap.get(p.id) ?? {};
      authorMap.set(p.id, {
        id: p.id,
        display_name: p.display_name,
        scarf: p.scarf as Scarf,
        avatar: p.avatar,
        user_tag: typeof meta.user_tag === 'string' ? meta.user_tag : undefined,
        photo_url: typeof meta.photo_url === 'string' ? meta.photo_url : undefined,
        university: typeof meta.university === 'string' ? meta.university : undefined,
      });
    }
  }

  const likesCountMap = new Map<string, number>();
  const likedByMeSet = new Set<string>();
  for (const l of likesRows ?? []) {
    likesCountMap.set(l.post_id, (likesCountMap.get(l.post_id) ?? 0) + 1);
    if (l.user_id === currentUserId) likedByMeSet.add(l.post_id);
  }

  const repostsCountMap = new Map<string, number>();
  const repostedByMeSet = new Set<string>();
  for (const r of repostsRows ?? []) {
    repostsCountMap.set(r.post_id, (repostsCountMap.get(r.post_id) ?? 0) + 1);
    if (r.user_id === currentUserId) repostedByMeSet.add(r.post_id);
  }

  const bookmarkedByMeSet = new Set<string>(
    (bookmarksRows ?? []).map((b) => b.post_id as string)
  );

  const repliesCountMap = new Map<string, number>();
  for (const rep of repliesRows ?? []) {
    if (rep.reply_to_id) {
      repliesCountMap.set(rep.reply_to_id, (repliesCountMap.get(rep.reply_to_id) ?? 0) + 1);
    }
  }

  const fallbackAuthor = (id: string): FeedAuthor => ({
    id,
    display_name: 'Campus Bird',
    scarf: 'green',
    avatar: '/avatars/avatar-01.svg',
  });

  return rows.map((r) => {
    let quoteOf: FeedQuotedPost | null = null;
    if (r.quote_of_id) {
      const q = quotedMap.get(r.quote_of_id);
      if (q) {
        quoteOf = {
          id: q.id,
          body: q.body,
          created_at: q.created_at,
          author: authorMap.get(q.author_id) ?? fallbackAuthor(q.author_id),
        };
      }
    }

    const author = authorMap.get(r.author_id) ?? fallbackAuthor(r.author_id);
    if (r.university && !author.university) {
      author.university = r.university;
    }

    return {
      ...r,
      author,
      quote_of: quoteOf,
      likes_count: likesCountMap.get(r.id) ?? 0,
      reposts_count: repostsCountMap.get(r.id) ?? 0,
      replies_count: repliesCountMap.get(r.id) ?? 0,
      liked_by_me: likedByMeSet.has(r.id),
      reposted_by_me: repostedByMeSet.has(r.id),
      bookmarked_by_me: bookmarkedByMeSet.has(r.id),
    };
  });
}

async function getBlockedUserIds(userId: string): Promise<Set<string>> {
  const admin = createAdminClient();
  const [{ data: blockedByMe }, { data: blockedMe }] = await Promise.all([
    admin.from('blocks').select('blocked_id').eq('blocker_id', userId),
    admin.from('blocks').select('blocker_id').eq('blocked_id', userId),
  ]);
  const set = new Set<string>();
  for (const b of blockedByMe ?? []) set.add(b.blocked_id as string);
  for (const b of blockedMe ?? []) set.add(b.blocker_id as string);
  return set;
}

export async function getFeedPosts(options: {
  scope?: FeedScope;
  userId?: string;
  userUniversity?: string;
  limit?: number;
  offset?: number;
}): Promise<FeedPost[]> {
  try {
    const supabase = createClient();
    let uid = options.userId;
    if (!uid) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];
      uid = user.id;
    }

    const admin = createAdminClient();
    const limit = options.limit ?? 30;
    const offset = options.offset ?? 0;
    const scope = options.scope ?? 'all';
    const blocked = await getBlockedUserIds(uid);

    if (scope === 'bookmarks') {
      const { data: bm } = await admin
        .from('feed_bookmarks')
        .select('post_id')
        .eq('user_id', uid)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);
      const ids = (bm ?? []).map((b) => b.post_id as string);
      if (ids.length === 0) return [];

      const { data: posts, error } = await admin
        .from('feed_posts')
        .select('id, author_id, body, university, reply_to_id, quote_of_id, created_at')
        .in('id', ids)
        .order('created_at', { ascending: false });
      if (error || !posts) return [];
      const filtered = (posts as RawPostRow[]).filter(
        (p) => !blocked.has(p.author_id) && isPostVisibleToUser(p, uid)
      );
      return hydratePosts(filtered, uid);
    }

    const fetchSize = scope === 'campus' ? limit * 3 : limit;
    const { data: posts, error } = await admin
      .from('feed_posts')
      .select('id, author_id, body, university, reply_to_id, quote_of_id, created_at')
      .is('reply_to_id', null)
      .order('created_at', { ascending: false })
      .range(offset, offset + fetchSize - 1);

    if (error || !posts) return [];

    let filtered = (posts as RawPostRow[]).filter(
      (p) => !blocked.has(p.author_id) && isPostVisibleToUser(p, uid)
    );

    if (scope === 'campus' && options.userUniversity) {
      const userNorm = normalizeUniText(options.userUniversity);
      filtered = filtered.filter(
        (p) => p.university && normalizeUniText(p.university) === userNorm
      );
    }

    const hydrated = await hydratePosts(filtered.slice(0, limit), uid);

    // Attach latest reposter badge if someone else reposted a post in this slice
    if (hydrated.length > 0 && offset === 0) {
      const ids = hydrated.map((p) => p.id);
      const { data: recentReposts } = await admin
        .from('feed_reposts')
        .select('post_id, user_id, created_at')
        .in('post_id', ids)
        .order('created_at', { ascending: false });

      if (recentReposts && recentReposts.length > 0) {
        const reposterIds = Array.from(new Set(recentReposts.map((r) => r.user_id as string)));
        const { data: reposterProfiles } = await admin
          .from('profiles')
          .select('id, display_name')
          .in('id', reposterIds);
        const nameMap = new Map(
          (reposterProfiles ?? []).map((p) => [p.id as string, p.display_name as string])
        );
        const firstRepostByPost = new Map<string, { id: string; display_name: string }>();
        for (const r of recentReposts) {
          const pid = r.post_id as string;
          const rid = r.user_id as string;
          if (!firstRepostByPost.has(pid) && !blocked.has(rid)) {
            firstRepostByPost.set(pid, {
              id: rid,
              display_name: rid === uid ? 'You' : nameMap.get(rid) || 'Someone',
            });
          }
        }
        return hydrated.map((p) => ({
          ...p,
          reposted_by: firstRepostByPost.get(p.id) ?? null,
        }));
      }
    }

    return hydrated;
  } catch (err) {
    console.warn('getFeedPosts error:', err);
    return [];
  }
}

export async function getFeedPostThread(
  postId: string,
  userId?: string
): Promise<{ root: FeedPost | null; replies: FeedPost[] }> {
  try {
    const supabase = createClient();
    let uid = userId;
    if (!uid) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { root: null, replies: [] };
      uid = user.id;
    }

    const admin = createAdminClient();
    const [{ data: rootRow }, { data: replyRows }, blocked] = await Promise.all([
      admin
        .from('feed_posts')
        .select('id, author_id, body, university, reply_to_id, quote_of_id, created_at')
        .eq('id', postId)
        .maybeSingle(),
      admin
        .from('feed_posts')
        .select('id, author_id, body, university, reply_to_id, quote_of_id, created_at')
        .eq('reply_to_id', postId)
        .order('created_at', { ascending: true })
        .limit(100),
      getBlockedUserIds(uid),
    ]);

    if (
      !rootRow ||
      blocked.has((rootRow as RawPostRow).author_id) ||
      !isPostVisibleToUser(rootRow as RawPostRow, uid)
    ) {
      return { root: null, replies: [] };
    }

    const filteredReplies = ((replyRows ?? []) as RawPostRow[]).filter(
      (r) => !blocked.has(r.author_id) && isPostVisibleToUser(r, uid)
    );

    const hydrated = await hydratePosts([rootRow as RawPostRow, ...filteredReplies], uid);
    return {
      root: hydrated[0] ?? null,
      replies: hydrated.slice(1),
    };
  } catch (err) {
    console.warn('getFeedPostThread error:', err);
    return { root: null, replies: [] };
  }
}
