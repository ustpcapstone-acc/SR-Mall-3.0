/**
 * Billing, payment and announcement emails. No access check here: callers
 * (server actions, /api/notify) must check who is asking first.
 */
import { prisma } from '@srmall/database';
import { sendMallEmail } from '@/lib/mall-email';
import { peso } from '@/lib/leasing';

export interface NotifyPayload {
  type: 'BILL_POSTED' | 'PAYMENT_CONFIRMED' | 'GENERAL_ANNOUNCEMENT' | 'ACCOUNT_CREATED' | 'ADMIN_NEW_USER_ALERT';
  email?: string;
  data?: {
    unitId?: string;
    shopName?: string;
    amount?: number;
    month?: string;
    referenceNo?: string;
    subject?: string;
    message?: string;
    portalUrl?: string;
    name?: string;
    email?: string;
  };
}

/** Gmail takes at most this many hidden recipients in one message comfortably. */
const BATCH = 90;

export async function sendNotifyEmail(payload: NotifyPayload) {
  const { type, email, data } = payload;
  const office = process.env.GMAIL_USER || '';
  const bills = '/tenantdashboard/payments';

  if (type === 'GENERAL_ANNOUNCEMENT') {
    // Current and incoming tenants. Their addresses stay hidden from each other.
    const tenants = await prisma.tenant.findMany({
      // Not customers whose application is still waiting.
      where: { status: { in: ['ACTIVE', 'PENDING'] }, user: { role: 'TENANT' } },
      select: { user: { select: { email: true } } },
    });
    const everyone = [...new Set(tenants.map((t) => t.user?.email).filter((e): e is string => Boolean(e)))];
    const subject = data?.subject || 'Announcement';
    for (let at = 0; at < everyone.length; at += BATCH) {
      await sendMallEmail(
        office,
        `Announcement: ${subject}`,
        { eyebrow: 'Announcement for tenants', title: subject, message: data?.message || '' },
        everyone.slice(at, at + BATCH),
      );
    }
    return;
  }

  if (type === 'ADMIN_NEW_USER_ALERT') {
    await sendMallEmail(office, 'New account registered', {
      eyebrow: 'New account',
      title: 'Someone new registered',
      message: 'A new account was created on SR Mall.',
      details: [
        ['Name', data?.name],
        ['Email', data?.email],
      ],
      link: '/admindashboard/user-management',
    });
    return;
  }

  if (!email) throw new Error('No email address to send to');

  if (type === 'BILL_POSTED') {
    await sendMallEmail(email, `New bill for ${data?.month || 'your unit'}`, {
      eyebrow: 'New bill',
      title: `Your bill for ${data?.month || 'this period'} is ready`,
      message: 'A new bill was posted to your account. You can pay online and upload your receipt, or pay at the management office.',
      details: [
        ['Shop', data?.shopName],
        ['Unit', data?.unitId],
        ['Amount due', peso(data?.amount || 0)],
      ],
      link: bills,
      ctaLabel: 'View my bill',
    });
  } else if (type === 'PAYMENT_CONFIRMED') {
    await sendMallEmail(email, 'Your payment was recorded', {
      eyebrow: 'Payment received',
      title: 'Thank you, your payment was recorded',
      message: 'The mall office has recorded your payment.',
      details: [
        ['Shop', data?.shopName],
        ['Unit', data?.unitId],
        ['Reference number', data?.referenceNo],
      ],
      link: bills,
      ctaLabel: 'View my payments',
    });
  } else if (type === 'ACCOUNT_CREATED') {
    await sendMallEmail(email, 'Welcome to SR Mall', {
      eyebrow: 'Your account',
      title: 'Welcome to SR Mall',
      message: `Hello ${data?.name || 'there'}, your account has been created.`,
      link: '/',
      ctaLabel: 'Visit SR Mall',
    });
  }
}
