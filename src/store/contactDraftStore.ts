import { create } from 'zustand';

/**
 * The contact being added right now, shared by the voice conversation and the
 * Contacts screen form, so speaking and typing always show the same thing.
 *
 * Steps: name → address → confirm (read back the last characters, then save).
 */
export type ContactDraftStep = 'name' | 'address' | 'confirm';

interface ContactDraftState {
  active: boolean;
  step: ContactDraftStep;
  name: string;
  address: string;
  start: (initial?: { name?: string; address?: string }) => void;
  setName: (name: string) => void;
  setAddress: (address: string) => void;
  setStep: (step: ContactDraftStep) => void;
  reset: () => void;
}

function nextStep(name: string, address: string): ContactDraftStep {
  if (!name.trim()) return 'name';
  if (!address.trim()) return 'address';
  return 'confirm';
}

export const useContactDraftStore = create<ContactDraftState>((set) => ({
  active: false,
  step: 'name',
  name: '',
  address: '',
  start: (initial = {}) => {
    const name = initial.name ?? '';
    const address = initial.address ?? '';
    set({ active: true, name, address, step: nextStep(name, address) });
  },
  setName: (name) => set((s) => ({ name, step: s.active ? nextStep(name, s.address) : s.step })),
  setAddress: (address) => set((s) => ({ address, step: s.active ? nextStep(s.name, address) : s.step })),
  setStep: (step) => set({ step }),
  reset: () => set({ active: false, step: 'name', name: '', address: '' }),
}));
