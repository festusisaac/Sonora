import { router } from 'expo-router';
import { VoiceLoop } from '../../services/speech/voiceLoop';

/** "Ask SONORA" from any screen: return to the assistant and open the microphone. */
export async function askSonora(): Promise<void> {
  try {
    router.dismissTo('/');
  } catch {
    router.navigate('/');
  }
  await VoiceLoop.start({ interruptSpeech: true });
}
