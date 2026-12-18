import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface SettingsState {
  openrouterApiKey: string;
  puterAuthToken: string;
  puterUsername: string;
  puterAuthSkipped: boolean;
  setOpenrouterApiKey: (key: string) => void;
  setPuterAuth: (token: string, username: string) => void;
  clearPuterAuth: () => void;
  setPuterAuthSkipped: (skipped: boolean) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      openrouterApiKey: '',
      puterAuthToken: '',
      puterUsername: '',
      puterAuthSkipped: false,
      setOpenrouterApiKey: (key) => set({ openrouterApiKey: key }),
      setPuterAuth: (token, username) =>
        set({ puterAuthToken: token, puterUsername: username, puterAuthSkipped: false }),
      clearPuterAuth: () => set({ puterAuthToken: '', puterUsername: '' }),
      setPuterAuthSkipped: (skipped) => set({ puterAuthSkipped: skipped }),
    }),
    {
      name: 'flipkart-genie-settings',
    }
  )
);
