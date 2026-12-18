"use client";

import { useState, useEffect } from "react";
import puter from "@heyputer/puter.js";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSettingsStore } from "@/store/settingsStore";
import { Settings, Key, LogIn, LogOut, ShieldCheck } from "lucide-react";

interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SettingsModal({ open, onOpenChange }: SettingsModalProps) {
  const {
    openrouterApiKey,
    setOpenrouterApiKey,
    puterAuthToken,
    puterUsername,
    setPuterAuth,
    clearPuterAuth,
  } = useSettingsStore();
  const [apiKey, setApiKey] = useState(openrouterApiKey);
  const [puterBusy, setPuterBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setApiKey(useSettingsStore.getState().openrouterApiKey);
    }
  }, [open]);

  const handleSave = () => {
    setOpenrouterApiKey(apiKey.trim());
    onOpenChange(false);
  };

  const handlePuterSignIn = async () => {
    setPuterBusy(true);
    try {
      const res = await puter.auth.signIn();
      const user = await puter.auth.getUser().catch(() => null);
      const token = res?.token || (puter as any)?.authToken || "";
      const username = res?.username || user?.username || "Puter User";
      if (token) setPuterAuth(token, username);
    } catch {
      // User cancelled or popup blocked
    } finally {
      setPuterBusy(false);
    }
  };

  const handlePuterSignOut = () => {
    try {
      puter.auth.signOut();
    } catch {
      // ignore
    }
    clearPuterAuth();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings className="w-5 h-5" />
            Application Settings
          </DialogTitle>
          <DialogDescription>
            Manage your Puter login session or configure an OpenRouter API key for Flipkart Genie AI.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 py-4">
          {/* Puter Account Section */}
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <span className="text-sm font-medium text-slate-700 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2874f0]" />
              Puter Account
            </span>
            {puterAuthToken ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-emerald-700">
                  Signed in as @{puterUsername || "Puter User"}
                </span>
                <Button size="sm" variant="outline" onClick={handlePuterSignOut} className="gap-1.5 text-xs">
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </Button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500">Not signed into Puter</span>
                <Button size="sm" onClick={handlePuterSignIn} disabled={puterBusy} className="gap-1.5 text-xs bg-[#2874f0] hover:bg-blue-700">
                  <LogIn className="w-3.5 h-3.5" />
                  {puterBusy ? "Signing in..." : "Sign in with Puter"}
                </Button>
              </div>
            )}
          </div>

          {/* OpenRouter Fallback Key */}
          <div className="flex flex-col gap-2">
            <label htmlFor="apiKey" className="text-sm font-medium text-slate-700 flex items-center gap-2">
              <Key className="w-4 h-4" />
              OpenRouter API Key (Fallback)
            </label>
            <Input
              id="apiKey"
              type="password"
              placeholder="sk-or-v1-..."
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="col-span-3"
            />
            <p className="text-xs text-slate-500">
              Stored in your browser&apos;s local storage and used as a fallback if Puter is not signed in.
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave}>Save changes</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
