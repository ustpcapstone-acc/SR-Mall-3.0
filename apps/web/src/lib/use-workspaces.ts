"use client";

import { getWorkspacesAction } from "@/app/actions/workspace";
import { invalidateSharedRequest, sharedRequest } from "@/lib/shared-request";

/*
 * The tenant's spaces and the one being worked on, shared by the sidebar and
 * the Find order button so opening a page asks once instead of twice (Next.js
 * sends a page's server calls one at a time). Kept briefly: the sidebar still
 * checks again on its own schedule to notice a switch made in another tab.
 */
const key = (userId: string) => `workspaces:${userId}`;

export function loadWorkspaces(userId: string | null | undefined) {
  if (!userId) return getWorkspacesAction();
  return sharedRequest(key(userId), () => getWorkspacesAction(), 10_000);
}

/** Ask again next time (after switching space). */
export function forgetWorkspaces(userId: string | null | undefined) {
  if (userId) invalidateSharedRequest(key(userId));
}
