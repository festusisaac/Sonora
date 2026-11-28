import { create } from 'zustand';
import {
  ConversationTurn,
  AssistantVisualState,
  WorkflowStep,
  PaymentDraftContext,
} from '../services/ai/aiTypes';

export interface AIStoreState {
  messages: ConversationTurn[];
  assistantState: AssistantVisualState;
  workflowStep: WorkflowStep;
  activeDraft: PaymentDraftContext | null;
  lastSpokenMessage: string | null;
  suggestedQuickReplies: string[];
  speechSpeed: number;
  /** 'unavailable' when the microphone permission is denied or recognition keeps failing. */
  micStatus: 'ok' | 'unavailable';
  /** True after the user turned the microphone off ("Mic off" state). */
  micPaused: boolean;
  /** True when the phone has no internet connection. */
  isOffline: boolean;

  // Actions
  addMessage: (message: ConversationTurn) => void;
  setAssistantState: (state: AssistantVisualState) => void;
  setWorkflowStep: (step: WorkflowStep) => void;
  setActiveDraft: (draft: PaymentDraftContext | null) => void;
  setLastSpokenMessage: (text: string | null) => void;
  setSuggestedQuickReplies: (replies: string[]) => void;
  setSpeechSpeed: (speed: number) => void;
  setMicStatus: (status: 'ok' | 'unavailable') => void;
  setMicPaused: (paused: boolean) => void;
  setOffline: (offline: boolean) => void;
  clearConversation: () => void;
}

export const useAIStore = create<AIStoreState>((set) => ({
  messages: [],
  assistantState: 'idle',
  workflowStep: 'idle',
  activeDraft: null,
  lastSpokenMessage: null,
  suggestedQuickReplies: ['Check Balance', 'Send XLM', 'My Address', 'Help'],
  speechSpeed: 1.0,
  micStatus: 'ok',
  micPaused: false,
  isOffline: false,

  addMessage: (message) =>
    set((state) => ({
      messages: [...state.messages.slice(-29), message],
    })),

  setAssistantState: (assistantState) => set({ assistantState }),

  setWorkflowStep: (workflowStep) => set({ workflowStep }),

  setActiveDraft: (activeDraft) => set({ activeDraft }),

  setLastSpokenMessage: (lastSpokenMessage) => set({ lastSpokenMessage }),

  setSuggestedQuickReplies: (suggestedQuickReplies) =>
    set({ suggestedQuickReplies }),

  setSpeechSpeed: (speechSpeed) => set({ speechSpeed }),

  setMicStatus: (micStatus) => set({ micStatus }),

  setMicPaused: (micPaused) => set({ micPaused }),

  setOffline: (isOffline) => set({ isOffline }),

  clearConversation: () =>
    set({
      messages: [],
      assistantState: 'idle',
      workflowStep: 'idle',
      activeDraft: null,
      lastSpokenMessage: null,
      suggestedQuickReplies: ['Check Balance', 'Send XLM', 'My Address', 'Help'],
    }),
}));
