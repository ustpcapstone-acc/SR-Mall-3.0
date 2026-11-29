import { NextResponse } from 'next/server';
import { sendMallEmail } from '@/lib/mall-email';

/**
 * Target of a Supabase database webhook. The webhook must send the header
 * "Authorization: Bearer <SUPABASE_WEBHOOK_SECRET>"; without that variable set
 * every call is refused.
 */
export async function POST(req: Request) {
  const secret = process.env.SUPABASE_WEBHOOK_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  try {
    const payload = await req.json();
    
    // Supabase Webhook payload structure for INSERT on auth.users
    const { record, type, table, schema } = payload;

    // Validate that this is an insert event on the auth.users table
    if (type !== 'INSERT' || table !== 'users' || schema !== 'auth') {
      // If it's not a new user registration, we skip it
      return NextResponse.json({ 
        success: false, 
        message: 'Ignore: Not an auth.users insert event' 
      });
    }

    if (!record) {
      return NextResponse.json({ success: false, message: 'No record found' }, { status: 400 });
    }

    const { email, raw_user_meta_data } = record;
    
    // Extract user's name from metadata (set by Google OAuth or manual signup)
    const name = raw_user_meta_data?.full_name || 
                 raw_user_meta_data?.name || 
                 email.split('@')[0];

    // Send the Welcome Email
    await sendMallEmail(email, 'Welcome to SR Mall', {
      eyebrow: 'Your account',
      title: 'Welcome to SR Mall',
      message: `Hello ${String(name)}, thank you for signing in. You can now use your account.`,
      link: '/',
      ctaLabel: 'Visit SR Mall',
    });

    console.log(`[WELCOME_EMAIL]: Sent successfully to ${email}`);

    return NextResponse.json({ 
      success: true, 
      message: 'Welcome email sent successfully' 
    });

  } catch (error: any) {
    console.error('[SEND_WELCOME_EMAIL_ERROR]:', error);
    return NextResponse.json({ 
      success: false, 
      error: error.message || 'An error occurred while sending the email' 
    }, { status: 500 });
  }
}
