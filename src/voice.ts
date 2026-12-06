// Speech-to-text on the phone (Google's recognizer). Never sends by itself: the transcript goes into the
// message box (live, while you talk), and you press send. Keeps listening through pauses until you tap stop.
import { useRef, useState } from 'react';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { logEvent } from './db';

const join = (...parts: string[]) => parts.map(p => p.trim()).filter(Boolean).join(' ');

/** onText(fullText) is called with the box text: what was there before + everything heard so far. */
export function useVoice(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const base = useRef('');       // box text when listening started
  const done = useRef('');       // finished phrases
  const partial = useRef('');    // phrase being spoken now
  const cancelled = useRef(false);

  const emit = () => onText(join(base.current, done.current, partial.current));

  useSpeechRecognitionEvent('result', e => {
    if (cancelled.current) return;
    const text = e.results[0]?.transcript ?? '';
    if (e.isFinal) {
      done.current = join(done.current, text);
      partial.current = '';
    } else {
      partial.current = text;
    }
    emit();
  });
  useSpeechRecognitionEvent('end', () => {
    setListening(false);
    if (cancelled.current) return;
    // Keep an unfinished phrase too (some recognizers end without a final result).
    done.current = join(done.current, partial.current);
    partial.current = '';
    emit();
    logEvent('voice_result', { text: done.current });
  });
  useSpeechRecognitionEvent('error', e => {
    setListening(false);
    logEvent('voice_error', { error: e.error, message: e.message });
    if (e.error === 'aborted' || cancelled.current) return;
    if (e.error === 'no-speech' || e.error === 'speech-timeout') {
      if (!done.current && !partial.current) setError("Didn't catch that. Tap the mic and try again.");
    } else {
      setError(`Voice error: ${e.message || e.error}`);
    }
  });

  async function start(currentText = '') {
    setError('');
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) { logEvent('voice_no_permission'); setError('Microphone permission is needed for voice.'); return; }
    if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      logEvent('voice_unavailable'); setError('Speech recognition is not available on this phone (install Google app / voice typing).'); return;
    }
    base.current = currentText;
    done.current = '';
    partial.current = '';
    cancelled.current = false;
    setListening(true);
    ExpoSpeechRecognitionModule.start({
      lang: 'en-IN', interimResults: true, continuous: true, addsPunctuation: true,
      // Older Android (no continuous mode): wait longer before deciding you finished.
      androidIntentOptions: {
        EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 8000,
        EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: 8000,
      },
    });
  }
  /** Stop listening; the final words land in the box via onText. */
  const stop = () => ExpoSpeechRecognitionModule.stop();
  /** Stop and put the box back to how it was. */
  const cancel = () => {
    cancelled.current = true;
    ExpoSpeechRecognitionModule.abort();
    setListening(false);
    onText(base.current);
  };

  return { listening, error, setError, start, stop, cancel };
}
