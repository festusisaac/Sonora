import { useCallback, useRef, useEffect } from 'react';
import { router, usePathname } from 'expo-router';
import { useAIStore } from '../store/aiStore';
import { useWalletStore } from '../store/walletStore';
import { SonoraAIOrchestrator } from '../services/ai/SonoraAIOrchestrator';
import { IntentResolver } from '../services/ai/intentResolver';
import { TTSService } from '../services/speech/tts';
import { VoiceLoop, type PhraseMeta } from '../services/speech/voiceLoop';
import { HapticsService } from '../services/device/haptics';

export function useSonoraAssistant() {
  const {
    messages,
    assistantState,
    workflowStep,
    activeDraft,
    lastSpokenMessage,
    suggestedQuickReplies,
    speechSpeed,
    setAssistantState,
    clearConversation,
  } = useAIStore();

  const pathname = usePathname();
  // Prevent concurrent duplicate processing of normal phrases
  const isProcessingInputRef = useRef(false);
  const processingRef = useRef<Promise<unknown> | null>(null);

  const processUserInput = useCallback(async (input: string, meta?: PhraseMeta) => {
    if (!input || !input.trim()) return;
    const orchestrator = SonoraAIOrchestrator.getInstance();

    // The user talked over SONORA: her reply was stopped, so let that reply finish
    // winding down (briefly), then handle the new request instead of dropping it
    if (meta?.bargeIn && isProcessingInputRef.current && processingRef.current) {
      await Promise.race([processingRef.current, new Promise((r) => setTimeout(r, 2500))]);
    }

    if (isProcessingInputRef.current) {
      // "Stop" and "Cancel" must ALWAYS work, even while SONORA is still thinking.
      const urgent = IntentResolver.resolve(input).intent;
      if (urgent === 'stop') {
        await TTSService.stop();
        return;
      }
      if (urgent === 'cancel') {
        await orchestrator.cancelActiveWorkflow();
        return;
      }
      // Let the user know the phrase was not lost silently
      void HapticsService.notificationWarning();
      return;
    }

    isProcessingInputRef.current = true;
    const run = (async () => {
      await HapticsService.impactLight();
      const latestPublicKey = useWalletStore.getState().publicKey;
      const response = await orchestrator.processUserInput(input, latestPublicKey);
      // Quick-reply buttons on the Assistant screen follow the latest reply
      useAIStore.getState().setSuggestedQuickReplies(response?.suggestedQuickReplies ?? []);
      return response;
    })();
    processingRef.current = run.catch(() => {});
    try {
      return await run;
    } finally {
      isProcessingInputRef.current = false;
      processingRef.current = null;
    }
  }, []);

  // The voice loop always routes phrases to the latest handler
  useEffect(() => {
    VoiceLoop.init(async (phrase, meta) => {
      await processUserInput(phrase, meta);
    });
  }, [processUserInput]);

  useEffect(() => {
    SonoraAIOrchestrator.getInstance().setCurrentScreen(pathname || '/');
  }, [pathname]);

  useEffect(() => {
    const orchestrator = SonoraAIOrchestrator.getInstance();
    orchestrator.setOnNavigate((target) => {
      try {
        router.push(target as any);
      } catch {
        // Ignore navigation errors in non-router contexts (e.g. unit tests)
      }
    });
  }, []);

  const startListening = useCallback(async () => {
    try {
      await VoiceLoop.start({ interruptSpeech: true });
    } catch {
      setAssistantState('idle');
    }
  }, [setAssistantState]);

  const stopListening = useCallback(async () => {
    await VoiceLoop.stop();
  }, []);

  const stopSpeaking = useCallback(async () => {
    await VoiceLoop.stop();
    await TTSService.stop();
    setAssistantState('idle');
  }, [setAssistantState]);

  const repeatLastResponse = useCallback(async () => {
    await HapticsService.selection();
    await processUserInput('repeat');
  }, [processUserInput]);

  const cancelWorkflow = useCallback(async () => {
    await HapticsService.impactLight();
    await SonoraAIOrchestrator.getInstance().cancelActiveWorkflow();
  }, []);

  return {
    messages,
    assistantState,
    workflowStep,
    activeDraft,
    lastSpokenMessage,
    suggestedQuickReplies,
    speechSpeed,
    startListening,
    stopListening,
    stopSpeaking,
    processUserInput,
    repeatLastResponse,
    cancelWorkflow,
    clearConversation,
  };
}
