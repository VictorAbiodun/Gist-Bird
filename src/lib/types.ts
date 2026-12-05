import type { PaperState } from './copy';

export interface InboxItem { id: string; state: 'landed' | 'opened'; landed_at: string; body: string | null; from_name: string; from_scarf: Scarf; from_avatar?: string; from_university?: string; interests: string[]; spot: string | null }
export interface SentItem { id: string; body: string; state: PaperState; sent_at: string; lands_at: string | null; origin: string; dest: string | null; chat_id: string | null }
export interface PaperView {
  role: 'author' | 'recipient'; id: string; state: PaperState; body: string | null;
  from_name: string | null; from_scarf: Scarf | null; from_avatar?: string | null; interests: string[] | null; spot: string | null;
  origin: string; sent_at: string; lands_at: string | null; dest: string | null; chat_id: string | null;
}
export type AccountType = 'student' | 'graduate' | 'general';

export interface ChatRow {
  id: string;
  other_id: string;
  other_name: string;
  other_scarf: Scarf;
  other_avatar?: string;
  other_user_tag?: string | null;
  other_account_type?: AccountType;
  other_school_verified?: boolean;
  other_e2ee_public_key?: string | null;
  paper_id?: string | null;
  last: string | null;
  last_at: string;
}
export interface ChatView {
  id: string;
  other_id: string;
  other_name: string;
  other_scarf: Scarf;
  other_avatar?: string;
  other_user_tag?: string | null;
  other_account_type?: AccountType;
  other_school_verified?: boolean;
  other_e2ee_public_key?: string | null;
  other_interests: string[];
  other_starter: string | null;
  paper_body: string | null;
  blocked: boolean;
  me: string;
}
export interface Message { id: number; chat_id: string; sender_id: string; body: string; created_at: string }
export interface MessageReactionGroup { emoji: string; users: string[] }
export type MessageReactionsMap = Record<number, MessageReactionGroup[]>;
export type MessageRepliesMap = Record<number, number>;
export interface ChatMessageMeta {
  deletedForMeIds: number[];
  deletedForAllIds: number[];
  editedIds: number[];
  starredIds: number[];
  pinnedMessageId: number | null;
  clearedAt: string | null;
  isMuted: boolean;
}
export interface Notice { id: string; kind: string; title: string; body: string | null; data: Record<string, string>; read_at: string | null; created_at: string }
export interface Profile {
  id: string;
  display_name: string;
  name_mode: 'real' | 'alias';
  scarf: Scarf;
  avatar?: string;
  bird_name?: string;
  interests: string[];
  favourite_spot: string | null;
  starter_prompt: string | null;
  status: 'active' | 'paused';
  paused_until: string | null;
  created_at?: string;
  papers_used?: number;
  user_tag?: string;
  university?: string;
  country?: string;
  age?: string;
  gender?: string;
  photo_url?: string;
  account_type?: AccountType;
  school_verified?: boolean;
  verified_school_email?: string;
}
export type Scarf = 'green' | 'lemon' | 'coral' | 'slate' | 'ink';
export const SCARF_HEX: Record<Scarf, string> = { green: '#0A7D3E', lemon: '#FFD23F', coral: '#FF6B57', slate: '#7F90A3', ink: '#0E2A1B' };

export type FeedScope = 'all' | 'campus' | 'bookmarks';

export interface FeedAuthor {
  id: string;
  display_name: string;
  user_tag?: string;
  avatar?: string | null;
  photo_url?: string;
  scarf: Scarf;
  university?: string;
  account_type?: AccountType;
  school_verified?: boolean;
}

export interface UserSearchResult {
  id: string;
  display_name: string;
  user_tag: string | null;
  avatar: string | null;
  photo_url: string | null;
  scarf: Scarf;
  university: string | null;
  account_type: AccountType;
  school_verified: boolean;
}

export interface FeedQuotedPost {
  id: string;
  body: string;
  created_at: string;
  author: FeedAuthor;
}

export interface FeedPost {
  id: string;
  author_id: string;
  body: string;
  university: string | null;
  reply_to_id: string | null;
  quote_of_id: string | null;
  created_at: string;
  author: FeedAuthor;
  quote_of?: FeedQuotedPost | null;
  reposted_by?: { id: string; display_name: string } | null;
  likes_count: number;
  reposts_count: number;
  replies_count: number;
  liked_by_me: boolean;
  reposted_by_me: boolean;
  bookmarked_by_me: boolean;
}

export interface FlockMember {
  user_id: string;
  display_name: string;
  user_tag: string | null;
  avatar: string | null;
  photo_url: string | null;
  scarf: Scarf;
  role: 'admin' | 'member';
  account_type?: AccountType;
  school_verified?: boolean;
}

export interface FlockMessage {
  id: number;
  flock_id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

export interface FlockRow {
  id: string;
  name: string;
  description: string | null;
  scarf: Scarf;
  member_count: number;
  last: string | null;
  last_sender_name: string | null;
  last_at: string;
}

export interface FlockDetail {
  id: string;
  name: string;
  description: string | null;
  scarf: Scarf;
  creator_id: string;
  created_at: string;
  me: string;
  my_role: 'admin' | 'member';
  members: FlockMember[];
  messages: FlockMessage[];
}
