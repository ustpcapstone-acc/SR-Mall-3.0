"use server";

/** The admin To do list: counts and ages of what is waiting, for the pages this account can open. */
import { prisma } from "@srmall/database";
import { holds, requireAccount } from "@/lib/action-guard";
import { RESERVATION_HOLD_MS } from "@/lib/reservation-window";
import { TODO, TODO_KEYS, type TodoItem, type TodoKey } from "@/lib/admin-todo";
import { inPH } from "@/lib/period-report-server";
import { sqlNow, systemTime } from "@/lib/clock";

type Row = Record<string, number | Date | null>;

export async function getAdminTodoAction(): Promise<{ success: true; data: TodoItem[] } | { success: false; error: string }> {
  try {
    const account = await requireAccount();
    if (account.type !== "ADMIN") return { success: false, error: "You don't have access to this." };
    const allowed = TODO_KEYS.filter((key) => holds(account, ...TODO[key].permissions));
    if (!allowed.length) return { success: true, data: [] };

    const today = `(${sqlNow()} AT TIME ZONE 'Asia/Manila')::date`;
    // One query for every count: the connection pool is small on Vercel.
    const parts: Record<TodoKey, string> = {
      slips: `(SELECT COUNT(*)::int AS n, MIN("updatedAt") AS oldest FROM "Invoice" WHERE "status" = 'REVIEWING')`,
      overdue: `(SELECT COUNT(*)::int AS n, MIN("dueDate") AS oldest FROM "Invoice"
                  WHERE "status" NOT IN ('PAID', 'VOID', 'REVIEWING') AND ("status" = 'OVERDUE' OR ${inPH('"dueDate"')}::date < ${today}))`,
      rentRequests: `(SELECT COUNT(*)::int AS n, MIN("createdAt") AS oldest FROM "RentRequest" WHERE "status" = 'PENDING')`,
      // Customers waiting to be accepted, then tenant accounts waiting to be verified.
      applications: `(SELECT COUNT(*)::int AS n, MIN(t."createdAt") AS oldest FROM "Tenant" t JOIN "User" u ON u."id" = t."userId"
                       WHERE t."status" = 'PENDING' AND u."role" IN ('CUSTOMER', 'USER'))`,
      verify: `(SELECT COUNT(*)::int AS n, MIN(t."createdAt") AS oldest FROM "Tenant" t JOIN "User" u ON u."id" = t."userId"
                 WHERE t."status" = 'PENDING' AND u."role" = 'TENANT')`,
      reservations: `(SELECT COUNT(*)::int AS n, MIN("updatedAt") AS oldest FROM "AreaSlot" WHERE "status" = 'RESERVED' AND "updatedAt" > $1)`,
      events: `(SELECT COUNT(*)::int AS n, MIN("createdAt") AS oldest FROM "EventInquiry" WHERE "status" = 'PENDING')`,
      leases: `(SELECT COUNT(*)::int AS n, MIN("endDate") AS oldest FROM "Lease" WHERE "status" = 'ACTIVE' AND "endDate" <= ${sqlNow()} + interval '7 days')`,
      complaints: `(SELECT COUNT(*)::int AS n, MIN("createdAt") AS oldest FROM "Complaint" WHERE "status" = 'NEW')`,
      promos: `(SELECT COUNT(*)::int AS n, MIN("createdAt") AS oldest FROM "TenantPromo" WHERE "status" = 'PENDING')`,
    };
    const select = allowed.map((key, i) => `q${i}.n AS "${key}_n", q${i}.oldest AS "${key}_oldest"`).join(", ");
    const from = allowed.map((key, i) => `${parts[key]} q${i}`).join(" CROSS JOIN ");
    // $1 belongs to the reservations count only; an unused parameter would be an error.
    const args = allowed.includes("reservations") ? [new Date(systemTime() - RESERVATION_HOLD_MS)] : [];
    const [row] = await prisma.$queryRawUnsafe<Row[]>(`SELECT ${select} FROM ${from}`, ...args);

    return {
      success: true,
      data: allowed.map((key) => {
        const oldest = row[`${key}_oldest`];
        return { key, count: Number(row[`${key}_n`] ?? 0), oldest: oldest instanceof Date ? oldest.toISOString() : null };
      }),
    };
  } catch (e) {
    console.error("[ADMIN_TODO]", e);
    return { success: false, error: "Couldn't load the to do list." };
  }
}
