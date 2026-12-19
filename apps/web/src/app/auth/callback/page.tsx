"use client";

import { useEffect, useRef, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/utils/supabase";
import { signInWithGoogleAction } from "@/app/actions/auth";
import { useAuth } from "@/app/providers";
import { takeGooglePortal, takeGoogleReturn, takeGoogleTerms } from "@/lib/google-portal";
import { PORTAL_LOGIN } from "@/lib/session";

function AuthCallbackPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useAuth();
  const [error, setError] = useState<string | null>(null);

  // The sign-in code works once, and so does the note of where to return.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const handleCallback = async () => {
      const portal = takeGooglePortal();
      const returnTo = takeGoogleReturn();
      try {
        const code = searchParams.get("code");
        let session = null;

        if (code) {
          // Explicit PKCE flow
          const { data, error: authError } = await supabase.auth.exchangeCodeForSession(code);
          if (authError) throw authError;
          session = data?.session;
        } else if (typeof window !== "undefined" && window.location.hash.includes("access_token")) {
          // Implicit flow (hash fragment)
          // Give Supabase a moment to parse the hash into the local session
          for (let i = 0; i < 15; i++) {
            const { data } = await supabase.auth.getSession();
            if (data?.session) {
              session = data.session;
              break;
            }
            await new Promise((r) => setTimeout(r, 200));
          }
        } else {
          // No auth data in URL, redirect silently
          router.push("/");
          return;
        }

        if (!session?.access_token) {
          throw new Error("Google sign-in did not complete. Please try again.");
        }

        // The server verifies the token with Supabase and enforces Gmail-only.
        const res = await signInWithGoogleAction(session.access_token, portal, takeGoogleTerms());
        if (!res.success) {
          await supabase.auth.signOut().catch(() => {});
          throw new Error(res.error);
        }

        login(res.data.id, res.data.name, res.data.email, res.data.role, res.data.avatarUrl);

        router.push(returnTo || res.redirectTo || "/");
      } catch (err: any) {
        console.error("Auth Callback Error:", err);
        setError(err?.message || "An unexpected error occurred");
        setTimeout(() => router.push(PORTAL_LOGIN[portal]), 5000);
      }
    };

    handleCallback();
  }, [searchParams, router, login]);

  return (
    <div className="min-h-screen bg-kumo-recessed flex flex-col items-center justify-center p-4">
      <div className="bg-kumo-base shadow-xl rounded-2xl p-8 max-w-md w-full border border-kumo-line text-center">
        {error ? (
          <div className="space-y-4">
            <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center mx-auto text-red-600 dark:text-red-400">
              ⚠️
            </div>
            <h2 className="text-xl font-semibold text-kumo-default">
              Authentication Error
            </h2>
            <p className="text-sm text-kumo-subtle">
              {error}
            </p>
            <p className="text-xs text-kumo-subtle">
              Taking you back to sign in...
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto"></div>
            <div className="space-y-2">
              <h2 className="text-xl font-semibold text-kumo-default">
                Completing Sign In
              </h2>
              <p className="text-sm text-kumo-subtle">
                Please wait while we secure your session and redirect you.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-kumo-recessed flex flex-col items-center justify-center p-4">
        <div className="bg-kumo-base shadow-xl rounded-2xl p-8 max-w-md w-full border border-kumo-line text-center">
          <div className="space-y-6">
            <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto"></div>
            <div className="space-y-2">
              <h2 className="text-xl font-semibold text-kumo-default">
                Loading Auth Session
              </h2>
              <p className="text-sm text-kumo-subtle">
                Signing you in...
              </p>
            </div>
          </div>
        </div>
      </div>
    }>
      <AuthCallbackPageContent />
    </Suspense>
  );
}

