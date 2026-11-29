import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession, type AccountType } from "@/lib/session";
import { canOpen, staffHomePath } from "@/lib/permissions";
import { loadAccount, staffAccess } from "@/lib/auth-server";
import { staffCanOpen, staffHome } from "@/lib/tenant-permissions";

/**
 * Keeps each dashboard behind its own portal:
 *   /admindashboard, /admin  -> staff accounts, and only the sections their role allows
 *   /tenantdashboard         -> tenant accounts (tenant staff: their role's sections)
 *   /account                 -> customer accounts
 * Server actions also check access themselves; this is the first gate.
 */
const AREAS: { prefix: string; type: AccountType; login: string }[] = [
  { prefix: "/admindashboard", type: "ADMIN", login: "/staff-portal" },
  { prefix: "/admin", type: "ADMIN", login: "/staff-portal" },
  { prefix: "/tenantdashboard", type: "TENANT", login: "/login?role=tenant" },
  { prefix: "/account", type: "CUSTOMER", login: "/login" },
];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const area = AREAS.find((a) => pathname === a.prefix || pathname.startsWith(a.prefix + "/"));
  if (!area) return NextResponse.next();

  const toLogin = (keepSession = false) => {
    const url = new URL(area.login, request.url);
    url.searchParams.set("next", pathname);
    const res = NextResponse.redirect(url);
    if (!keepSession) res.cookies.delete(SESSION_COOKIE);
    return res;
  };

  const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return toLogin();

  const account = await loadAccount(session.uid, session.typ);
  // A session whose account is gone, blocked or has changed role ends here.
  if (!account || account.isBlacklisted || account.type !== session.typ) return toLogin();
  // A good session for another area is kept out, but not signed out: a role can
  // change while a page of the old one is still sending requests.
  if (account.type !== area.type) return toLogin(true);

  if (area.type === "ADMIN") {
    const access = staffAccess(account);
    if (!canOpen(access, pathname)) {
      const home = staffHomePath(access);
      // Avoid a loop if even the home page is off limits.
      if (home === pathname) return toLogin();
      return NextResponse.redirect(new URL(home, request.url));
    }
  }
  // Tenant staff: only the sections of their space that their role opens, and
  // only the customer inbox (the mall-office inbox belongs to the owner).
  const staff = area.type === "TENANT" ? account.tenantStaff : null;
  if (staff) {
    const home = staffHome(staff.permissions);
    const isMessenger = pathname.startsWith("/tenantdashboard/customer-messenger");
    if (!staffCanOpen(staff.permissions, pathname)) {
      if (home.split("?")[0] === pathname) return toLogin();
      return NextResponse.redirect(new URL(home, request.url));
    }
    if (isMessenger && request.method === "GET" && request.nextUrl.searchParams.get("inbox") !== "customers") {
      const url = request.nextUrl.clone();
      url.searchParams.set("inbox", "customers");
      return NextResponse.redirect(url);
    }
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admindashboard/:path*", "/admin/:path*", "/tenantdashboard/:path*", "/account/:path*"],
};
