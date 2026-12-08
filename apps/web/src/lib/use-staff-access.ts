"use client";

import { useEffect, useState } from "react";
import { getMyStaffAccessAction } from "@/app/actions/staff";
import { useAuth } from "@/app/providers";
import { invalidateSharedRequest, sharedRequest } from "@/lib/shared-request";

/*
 * What this staff account may open, asked for once per page and shared.
 *
 * The sidebar, top bar buttons and page panels each used to ask the server on
 * their own: four identical calls on the Admin Dashboard alone. Next.js sends
 * a page's server calls one at a time, so each copy made the page and any
 * click wait longer. Keyed by account, so signing in as someone else never
 * reuses the last person's answer. The server still checks every action.
 */
const key = (userId: string) => `staff-access:${userId}`;

export type MyStaffAccess = Awaited<ReturnType<typeof getMyStaffAccessAction>>;

export function loadMyStaffAccess(userId: string | null | undefined): Promise<MyStaffAccess> {
  if (!userId) return Promise.resolve(null);
  return sharedRequest(key(userId), () => getMyStaffAccessAction(), 60_000);
}

/** Ask again next time (after a failed load, or a role change the caller knows about). */
export function forgetMyStaffAccess(userId: string | null | undefined) {
  if (userId) invalidateSharedRequest(key(userId));
}

/** This account's access: undefined while loading, null when it isn't staff. */
export function useMyStaffAccess(): MyStaffAccess | undefined {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [state, setState] = useState<{ for: string | null; access: MyStaffAccess | undefined }>({ for: null, access: undefined });
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    loadMyStaffAccess(userId)
      .then((access) => alive && setState({ for: userId, access }))
      .catch(() => alive && setState({ for: userId, access: null }));
    return () => {
      alive = false;
    };
  }, [userId]);
  return state.for === userId ? state.access : undefined;
}
