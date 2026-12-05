'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { FeedPostCard } from './FeedPostCard';
import { FeedComposeModal } from './FeedComposeModal';
import { ProfilePreviewModal, type ProfilePreviewData } from './ProfilePreviewModal';
import { Icon } from './Icon';
import { UniversityLogo } from './UniversityLogo';
import { findUniversity, normalizeUniText } from '@/lib/universities';
import {
  createFeedPost,
  deleteFeedPost,
  loadMoreFeedPosts,
  toggleFeedBookmark,
  toggleFeedLike,
  toggleFeedRepost,
} from '@/app/actions/feed';
import { fetchFriendProfilePreview } from '@/app/actions/profilePreview';
import { trackEvent } from '@/lib/analytics';
import type { FeedAuthor, FeedPost, FeedScope, Profile } from '@/lib/types';

interface FeedClientProps {
  initialPosts: FeedPost[];
  profile: Profile;
}

export function FeedClient({ initialPosts, profile }: FeedClientProps) {
  const router = useRouter();
  const [posts, setPosts] = useState<FeedPost[]>(initialPosts);
  const [scope, setScope] = useState<FeedScope>('all');
  const [composeOpen, setComposeOpen] = useState(false);
  const [quoteTarget, setQuoteTarget] = useState<FeedPost | null>(null);
  const [hasNewPosts, setHasNewPosts] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(initialPosts.length >= 30);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [authorPreview, setAuthorPreview] = useState<ProfilePreviewData | null>(null);
  const [profileCache, setProfileCache] = useState<Record<string, ProfilePreviewData>>({});

  useEffect(() => {
    setPosts(initialPosts);
  }, [initialPosts]);

  // Realtime listener for new posts
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('feed-posts-stream')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'feed_posts' },
        (payload) => {
          const row = payload.new as { author_id?: string; reply_to_id?: string | null };
          if (!row.reply_to_id && row.author_id !== profile.id) {
            setHasNewPosts(true);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [profile.id]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  };

  const userUni = profile.university;
  const userUniMeta = findUniversity(userUni);

  const visiblePosts = useMemo(() => {
    let base = posts;
    if (scope === 'bookmarks') {
      base = base.filter((p) => p.bookmarked_by_me);
    } else if (scope === 'campus' && userUni) {
      const norm = normalizeUniText(userUni);
      base = base.filter((p) => {
        const uni = p.author.university || p.university;
        return uni ? normalizeUniText(uni) === norm : false;
      });
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (p) =>
        p.body.toLowerCase().includes(q) ||
        p.author.display_name.toLowerCase().includes(q) ||
        (p.author.user_tag && p.author.user_tag.toLowerCase().includes(q)) ||
        (p.author.university && p.author.university.toLowerCase().includes(q))
    );
  }, [posts, scope, userUni, searchQuery]);

  const handleCreatePost = async (body: string, quoteOfId?: string) => {
    const res = await createFeedPost({ body, quoteOfId });
    if (!res.error) {
      const quotedSource = quoteOfId ? posts.find((p) => p.id === quoteOfId) ?? null : null;
      const newPost: FeedPost = {
        id: res.id || `temp-${Date.now()}`,
        author_id: profile.id,
        body,
        university: profile.university ?? null,
        reply_to_id: null,
        quote_of_id: quoteOfId ?? null,
        created_at: new Date().toISOString(),
        author: {
          id: profile.id,
          display_name: profile.display_name,
          user_tag: profile.user_tag,
          avatar: profile.avatar,
          photo_url: profile.photo_url,
          scarf: profile.scarf,
          university: profile.university,
          account_type: profile.account_type,
          school_verified: profile.school_verified,
        },
        quote_of: quotedSource
          ? {
              id: quotedSource.id,
              body: quotedSource.body,
              created_at: quotedSource.created_at,
              author: quotedSource.author,
            }
          : null,
        likes_count: 0,
        reposts_count: 0,
        replies_count: 0,
        liked_by_me: false,
        reposted_by_me: false,
        bookmarked_by_me: false,
      };
      setPosts((prev) => [newPost, ...prev]);
      trackEvent('feed_post_created', { is_quote: Boolean(quoteOfId) });
      showToast('Posted!');
      router.refresh();
    }
    return res;
  };

  const handleLike = async (postId: string) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              liked_by_me: !p.liked_by_me,
              likes_count: p.liked_by_me ? Math.max(0, p.likes_count - 1) : p.likes_count + 1,
            }
          : p
      )
    );
    await toggleFeedLike(postId);
  };

  const handleRepost = async (postId: string) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              reposted_by_me: !p.reposted_by_me,
              reposts_count: p.reposted_by_me
                ? Math.max(0, p.reposts_count - 1)
                : p.reposts_count + 1,
            }
          : p
      )
    );
    const res = await toggleFeedRepost(postId);
    if (!res.error) {
      showToast(res.reposted ? 'Reposted' : 'Removed repost');
    }
  };

  const handleBookmark = async (postId: string) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, bookmarked_by_me: !p.bookmarked_by_me } : p
      )
    );
    const res = await toggleFeedBookmark(postId);
    if (!res.error) {
      showToast(res.bookmarked ? 'Saved to Bookmarks' : 'Removed from Bookmarks');
    }
  };

  const handleDelete = async (postId: string) => {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    const res = await deleteFeedPost(postId);
    if (res.error) {
      showToast(res.error);
      router.refresh();
    } else {
      showToast('Post deleted');
    }
  };

  const handleShare = async (post: FeedPost) => {
    const url = `${window.location.origin}/feed/${post.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${post.author.display_name} on Gist Bird`, text: post.body, url });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link copied');
    } catch {
      showToast('Could not copy link');
    }
  };

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const more = await loadMoreFeedPosts({
        scope,
        offset: posts.length,
        userUniversity: profile.university,
      });
      if (more.length < 30) setHasMore(false);
      if (more.length > 0) {
        setPosts((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...more.filter((p) => !seen.has(p.id))];
        });
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSelectAuthor = async (author: FeedAuthor) => {
    const cached = profileCache[author.id];
    if (cached) {
      setAuthorPreview(cached);
      return;
    }
    const fallback: ProfilePreviewData = {
      userId: author.id,
      displayName: author.display_name,
      userTag: author.user_tag,
      avatar: author.avatar ?? '/avatars/avatar-01.svg',
      photoUrl: author.photo_url,
      scarf: author.scarf,
      university: author.school_verified ? author.university : undefined,
      accountType: author.account_type,
      schoolVerified: author.school_verified,
      interests: [],
      isOwnProfile: author.id === profile.id,
    };
    setAuthorPreview(fallback);
    try {
      const full = await fetchFriendProfilePreview(author.id);
      if (full) {
        const enriched = { ...full, isOwnProfile: author.id === profile.id };
        setProfileCache((prev) => ({ ...prev, [author.id]: enriched }));
        setAuthorPreview((curr) =>
          curr?.displayName === author.display_name ? enriched : curr
        );
      }
    } catch {
      // keep fallback preview
    }
  };

  return (
    <main className="min-h-[calc(100dvh-88px)] bg-bg pb-24">
      {/* Sticky Header + School Scope Tabs */}
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 px-4 pb-2.5 pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-[22px] font-bold text-ink">Feed</h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowSearch((v) => {
                  if (v) setSearchQuery('');
                  return !v;
                });
              }}
              aria-label="Search feed"
              className={`flex h-8 w-8 items-center justify-center rounded-full border transition active:scale-90 ${
                showSearch
                  ? 'border-primary bg-primary/10'
                  : 'border-line bg-bg hover:bg-surface-alt'
              }`}
            >
              <Icon name="search" size={15} />
            </button>
            <button
              type="button"
              onClick={() => {
                setQuoteTarget(null);
                setComposeOpen(true);
              }}
              className="rounded-full bg-primary px-3.5 py-1.5 text-[12.5px] font-bold text-on-primary shadow-xs transition active:scale-95"
            >
              + Dump thought
            </button>
          </div>
        </div>

        <AnimatePresence>
          {showSearch && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-2 flex items-center gap-2 rounded-full border border-line bg-bg px-3.5 py-1.5">
                <Icon name="search" size={14} className="shrink-0 opacity-70" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search thoughts, people, or school…"
                  autoFocus
                  className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink placeholder:text-muted focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="text-muted hover:text-ink"
                  >
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Scope Segmented Pills */}
        <div className="mt-2.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-[12px] font-bold transition active:scale-95 ${
              scope === 'all'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'bg-surface-alt text-muted hover:text-ink'
            }`}
          >
            <Icon name="globe" size={14} />
            <span>All Schools</span>
          </button>
          <button
            type="button"
            onClick={() => setScope('campus')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-[12px] font-bold transition active:scale-95 ${
              scope === 'campus'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'bg-surface-alt text-muted hover:text-ink'
            }`}
          >
            {userUni ? (
              <UniversityLogo university={userUni} size={13} />
            ) : (
              <Icon name="school" size={13} />
            )}
            <span className="truncate">{userUniMeta?.shortName || 'My School'}</span>
          </button>
          <button
            type="button"
            onClick={() => setScope('bookmarks')}
            className={`flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-bold transition active:scale-95 ${
              scope === 'bookmarks'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'bg-surface-alt text-muted hover:text-ink'
            }`}
          >
            <Icon name="bookmark" size={13} />
            <span>Saved</span>
          </button>
        </div>
      </header>

      {/* New Posts Floating Pill */}
      <AnimatePresence>
        {hasNewPosts && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="sticky top-28 z-30 flex justify-center pt-2"
          >
            <button
              type="button"
              onClick={() => {
                setHasNewPosts(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
                router.refresh();
              }}
              className="rounded-full bg-primary px-4 py-1.5 text-[12px] font-bold text-on-primary shadow-lg transition active:scale-95"
            >
              ↑ New posts available
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Feed Stream */}
      {scope === 'campus' && !userUni ? (
        <div className="mx-5 mt-8 rounded-card border border-line bg-surface p-6 text-center">
          <p className="font-display text-[17px] font-bold text-ink">Set your campus first</p>
          <p className="mt-1 text-[13px] text-muted">
            Pick your university in your profile so we can filter posts from your school.
          </p>
          <Link
            href="/me/edit"
            className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-btn bg-primary px-5 text-[13px] font-bold text-on-primary"
          >
            Choose My University
          </Link>
        </div>
      ) : visiblePosts.length === 0 ? (
        <div className="mx-5 mt-8 rounded-card border border-line bg-surface p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-alt text-primary">
            <Icon name={scope === 'bookmarks' ? 'bookmark' : 'chat'} size={24} />
          </div>
          <p className="mt-2 font-display text-[17px] font-bold text-ink">
            {scope === 'bookmarks'
              ? 'No saved posts yet'
              : scope === 'campus'
              ? `No posts from ${userUniMeta?.shortName || 'your school'} yet`
              : 'Be the first to dump a thought'}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {scope === 'bookmarks'
              ? 'Tap the bookmark icon on any post to save it here.'
              : 'Share what is happening on campus right now.'}
          </p>
          {scope !== 'bookmarks' && (
            <button
              type="button"
              onClick={() => {
                setQuoteTarget(null);
                setComposeOpen(true);
              }}
              className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-btn bg-primary px-5 text-[13px] font-bold text-on-primary active:scale-95 transition"
            >
              Write a post
            </button>
          )}
        </div>
      ) : (
        <div>
          {visiblePosts.map((post) => (
            <FeedPostCard
              key={post.id}
              post={post}
              me={profile.id}
              onLike={handleLike}
              onRepost={handleRepost}
              onQuote={(p) => {
                setQuoteTarget(p);
                setComposeOpen(true);
              }}
              onBookmark={handleBookmark}
              onDelete={handleDelete}
              onShare={handleShare}
              onSelectAuthor={handleSelectAuthor}
            />
          ))}
          {hasMore && (
            <div className="flex justify-center py-5">
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="rounded-full border border-line bg-surface px-5 py-2 text-[13px] font-bold text-primary shadow-xs transition active:scale-95 disabled:opacity-50"
              >
                {loadingMore ? 'Loading…' : 'Load older posts'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Floating Compose FAB */}
      <button
        type="button"
        onClick={() => {
          setQuoteTarget(null);
          setComposeOpen(true);
        }}
        aria-label="New post"
        className="fixed bottom-24 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-2xl font-bold text-on-primary shadow-xl transition active:scale-90 sm:right-[calc(50%-224px)]"
      >
        +
      </button>

      {/* Compose / Quote Modal */}
      <FeedComposeModal
        open={composeOpen}
        profile={profile}
        quotePost={quoteTarget}
        onClose={() => {
          setComposeOpen(false);
          setQuoteTarget(null);
        }}
        onSubmit={handleCreatePost}
      />

      {/* Author Profile Preview */}
      {authorPreview && (
        <ProfilePreviewModal
          open={Boolean(authorPreview)}
          onClose={() => setAuthorPreview(null)}
          data={authorPreview}
        />
      )}

      {/* Toast Pill */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink/90 px-4 py-2 text-[12px] font-bold text-white shadow-lg"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
