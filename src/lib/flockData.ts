import 'server-only';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { MESSAGE_TTL_MS } from '@/lib/security';
import type { AccountType, FlockDetail, FlockMember, FlockMessage, FlockRow, Scarf } from '@/lib/types';

const uuidSchema = z.string().uuid();

export async function getFlocks(): Promise<FlockRow[]> {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return [];

    const admin = createAdminClient();
    const { data: memberships } = await admin
      .from('flock_members')
      .select('flock_id')
      .eq('user_id', user.id);

    const flockIds = (memberships ?? []).map((m) => m.flock_id as string);
    if (flockIds.length === 0) return [];

    const cutoffIso = new Date(Date.now() - MESSAGE_TTL_MS).toISOString();

    const [{ data: flocks }, { data: allMembers }, { data: recentMsgs }] = await Promise.all([
      admin
        .from('flocks')
        .select('id, name, description, scarf, created_at')
        .in('id', flockIds),
      admin
        .from('flock_members')
        .select('flock_id, user_id')
        .in('flock_id', flockIds),
      admin
        .from('flock_messages')
        .select('id, flock_id, sender_id, body, created_at')
        .in('flock_id', flockIds)
        .gte('created_at', cutoffIso)
        .order('id', { ascending: false })
        .limit(200),
    ]);

    if (!flocks || flocks.length === 0) return [];

    const memberCountMap = new Map<string, number>();
    for (const m of allMembers ?? []) {
      const fid = m.flock_id as string;
      memberCountMap.set(fid, (memberCountMap.get(fid) ?? 0) + 1);
    }

    const latestByFlock = new Map<
      string,
      { sender_id: string; body: string; created_at: string }
    >();
    const senderIds = new Set<string>();
    for (const msg of recentMsgs ?? []) {
      const fid = msg.flock_id as string;
      if (!latestByFlock.has(fid)) {
        latestByFlock.set(fid, {
          sender_id: msg.sender_id as string,
          body: msg.body as string,
          created_at: msg.created_at as string,
        });
        senderIds.add(msg.sender_id as string);
      }
    }

    const senderNameMap = new Map<string, string>();
    if (senderIds.size > 0) {
      const { data: senderProfiles } = await admin
        .from('profiles')
        .select('id, display_name')
        .in('id', Array.from(senderIds));
      for (const sp of senderProfiles ?? []) {
        senderNameMap.set(sp.id as string, sp.display_name as string);
      }
    }

    return flocks
      .map((f): FlockRow => {
        const fid = f.id as string;
        const latest = latestByFlock.get(fid);
        return {
          id: fid,
          name: f.name as string,
          description: (f.description as string | null) ?? null,
          scarf: (f.scarf as Scarf) ?? 'green',
          member_count: memberCountMap.get(fid) ?? 1,
          last: latest?.body ?? null,
          last_sender_name: latest ? senderNameMap.get(latest.sender_id) ?? 'Member' : null,
          last_at: latest?.created_at ?? (f.created_at as string),
        };
      })
      .sort((a, b) => new Date(b.last_at).getTime() - new Date(a.last_at).getTime());
  } catch (err) {
    console.warn('getFlocks error:', err);
    return [];
  }
}

export async function getFlockDetail(flockId: string): Promise<FlockDetail | null> {
  if (!uuidSchema.safeParse(flockId).success) return null;

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    const admin = createAdminClient();
    const { data: membership } = await admin
      .from('flock_members')
      .select('role')
      .eq('flock_id', flockId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!membership) return null;

    const cutoffIso = new Date(Date.now() - MESSAGE_TTL_MS).toISOString();

    const [{ data: flock }, { data: memberRows }, { data: messageRows }] = await Promise.all([
      admin
        .from('flocks')
        .select('id, name, description, scarf, creator_id, created_at')
        .eq('id', flockId)
        .maybeSingle(),
      admin
        .from('flock_members')
        .select('user_id, role, joined_at')
        .eq('flock_id', flockId)
        .order('joined_at', { ascending: true }),
      admin
        .from('flock_messages')
        .select('id, flock_id, sender_id, body, created_at')
        .eq('flock_id', flockId)
        .gte('created_at', cutoffIso)
        .order('id', { ascending: false })
        .limit(250),
    ]);

    if (!flock) return null;

    const userIds = (memberRows ?? []).map((m) => m.user_id as string);
    const { data: profs } =
      userIds.length > 0
        ? await admin
            .from('profiles')
            .select('id, display_name, user_tag, avatar, photo_url, scarf, account_type, school_verified')
            .in('id', userIds)
        : { data: [] };

    const profMap = new Map<string, Record<string, unknown>>();
    for (const p of profs ?? []) {
      profMap.set(p.id as string, p as Record<string, unknown>);
    }

    const members: FlockMember[] = (memberRows ?? []).map((m) => {
      const uid = m.user_id as string;
      const p = profMap.get(uid) ?? {};
      const accountType = (
        p.account_type === 'graduate' || p.account_type === 'general'
          ? p.account_type
          : 'student'
      ) as AccountType;
      const verified = accountType !== 'general' && Boolean(p.school_verified);
      return {
        user_id: uid,
        display_name: typeof p.display_name === 'string' ? p.display_name : 'Campus Bird',
        user_tag: typeof p.user_tag === 'string' ? p.user_tag : null,
        avatar: typeof p.avatar === 'string' ? p.avatar : null,
        photo_url: typeof p.photo_url === 'string' ? p.photo_url : null,
        scarf: (p.scarf as Scarf) ?? 'green',
        role: m.role === 'admin' ? 'admin' : 'member',
        account_type: accountType,
        school_verified: verified,
      };
    });

    const messages: FlockMessage[] = ((messageRows ?? []) as FlockMessage[])
      .slice()
      .reverse();

    return {
      id: flock.id as string,
      name: flock.name as string,
      description: (flock.description as string | null) ?? null,
      scarf: (flock.scarf as Scarf) ?? 'green',
      creator_id: flock.creator_id as string,
      created_at: flock.created_at as string,
      me: user.id,
      my_role: membership.role === 'admin' ? 'admin' : 'member',
      members,
      messages,
    };
  } catch (err) {
    console.warn('getFlockDetail error:', err);
    return null;
  }
}
