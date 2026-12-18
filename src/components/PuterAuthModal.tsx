"use client";

import { useEffect, useState } from "react";
import puter from "@heyputer/puter.js";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useSettingsStore } from "@/store/settingsStore";
import { Sparkles, LogIn, ShieldCheck, Loader2, LogOut } from "lucide-react";

interface PuterAuthModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function readBrowserPuterToken(): string {
  const fromSdk = (puter as any)?.authToken;
  if (typeof fromSdk === "string" && fromSdk.trim()) return fromSdk.trim();
  if (typeof window !== "undefined") {
    const stored =
      window.localStorage.getItem("puter.auth.token") ||
      window.localStorage.getItem("puterAuthToken");
    if (stored && stored.trim()) return stored.trim();
  }
  return "";
}

export function PuterAuthModal({ open, onOpenChange }: PuterAuthModalProps) {
  const {
    puterAuthToken,
    puterUsername,
    setPuterAuth,
    clearPuterAuth,
    setPuterAuthSkipped,
  } = useSettingsStore();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync existing Puter browser session or prompt sign-in on first load
  useEffect(() => {
    let cancelled = false;

    async function checkInitialPuterSession() {
      try {
        const signedIn = typeof puter?.auth?.isSignedIn === "function" && puter.auth.isSignedIn();
        if (signedIn) {
          const user = await puter.auth.getUser().catch(() => null);
          if (cancelled) return;
          const token = readBrowserPuterToken() || useSettingsStore.getState().puterAuthToken;
          if (user?.username || token) {
            setPuterAuth(token, user?.username || useSettingsStore.getState().puterUsername || "Puter User");
          }
          return;
        }
      } catch {
        // Ignore silent session check failures and prompt login if needed
      }

      if (cancelled) return;
      const state = useSettingsStore.getState();
      if (!state.puterAuthToken && !state.puterAuthSkipped) {
        onOpenChange(true);
      }
    }

    checkInitialPuterSession();
    return () => {
      cancelled = true;
    };
  }, [onOpenChange, setPuterAuth]);

  const handleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await puter.auth.signIn();
      if (!result?.success && result?.error) {
        throw new Error(result.error);
      }
      const user = await puter.auth.getUser().catch(() => null);
      const token = result?.token || readBrowserPuterToken();
      const username = result?.username || user?.username || "Puter User";

      if (!token) {
        throw new Error("Signed in, but no Puter auth token was returned.");
      }

      setPuterAuth(token, username);
      onOpenChange(false);
    } catch (err: any) {
      const code = err?.error || err?.message || "Sign-in was cancelled or blocked.";
      if (code === "popup_blocked") {
        setError("Popup was blocked by your browser. Please allow popups and try again.");
      } else if (code === "auth_window_closed") {
        setError("Puter sign-in window was closed before completing login.");
      } else {
        setError(String(code));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = () => {
    try {
      puter.auth.signOut();
    } catch {
      // Ignore if SDK session already cleared
    }
    clearPuterAuth();
    setError(null);
  };

  const handleContinueWithoutPuter = () => {
    setPuterAuthSkipped(true);
    setError(null);
    onOpenChange(false);
  };

  const isConnected = Boolean(puterAuthToken || puterUsername);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ffe500]">
              <Sparkles className="h-4 w-4 text-[#2874f0]" />
            </span>
            Welcome to Flipkart Genie
          </DialogTitle>
          <DialogDescription>
            Sign in with your Puter account to power AI shopping &amp; grocery assistance directly with your session.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {isConnected ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                Connected to Puter as @{puterUsername || "Puter User"}
              </div>
              <p className="text-xs text-emerald-700">
                Your Puter token is active and will be used automatically for Ask Genie and Grocery Genie.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
              <p className="font-semibold text-slate-800">Why sign in with Puter?</p>
              <p>Uses Puter&apos;s user-pays AI session with instant model access—no manual API key setup required.</p>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          {isConnected ? (
            <>
              <Button onClick={() => onOpenChange(false)} className="w-full bg-[#2874f0] hover:bg-blue-700">
                Continue Shopping
              </Button>
              <Button variant="outline" onClick={handleSignOut} className="w-full gap-2 text-red-600 hover:text-red-700">
                <LogOut className="h-4 w-4" />
                Sign Out of Puter
              </Button>
            </>
          ) : (
            <>
              <Button
                onClick={handleSignIn}
                disabled={loading}
                className="w-full gap-2 bg-[#2874f0] hover:bg-blue-700 text-white"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
                {loading ? "Waiting for Puter Sign-In..." : "Sign in with Puter"}
              </Button>
              <Button variant="ghost" onClick={handleContinueWithoutPuter} disabled={loading} className="w-full text-slate-500">
                Continue with OpenRouter / Guest Mode
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
