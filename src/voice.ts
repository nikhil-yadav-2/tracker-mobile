// Speech-to-text on the phone (Google's recognizer). Calls onFinal with the transcript when you stop talking.
import { useRef, useState } from 'react';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { logEvent } from './db';

export function useVoice(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState('');
  const [error, setError] = useState('');
  const sent = useRef(false);
  const last = useRef('');

  useSpeechRecognitionEvent('result', e => {
    const text = e.results[0]?.transcript ?? '';
    last.current = text;
    setPartial(text);
    if (e.isFinal && text.trim() && !sent.current) {
      sent.current = true;
      logEvent('voice_result', { text, confidence: e.results[0]?.confidence });
      onFinal(text.trim());
      setPartial('');
    }
  });
  useSpeechRecognitionEvent('end', () => {
    setListening(false);
    // Some recognizers end without a final flag: send what we heard.
    if (!sent.current && last.current.trim()) { sent.current = true; onFinal(last.current.trim()); }
    setPartial('');
  });
  useSpeechRecognitionEvent('error', e => {
    setListening(false);
    setPartial('');
    logEvent('voice_error', { error: e.error, message: e.message });
    if (e.error !== 'aborted') {
      setError(e.error === 'no-speech' || e.error === 'speech-timeout' ? "Didn't catch that. Tap the mic and try again." : `Voice error: ${e.message || e.error}`);
    }
  });

  async function start() {
    setError('');
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) { logEvent('voice_no_permission'); setError('Microphone permission is needed for voice.'); return; }
    if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      logEvent('voice_unavailable'); setError('Speech recognition is not available on this phone (install Google app / voice typing).'); return;
    }
    sent.current = false;
    last.current = '';
    setPartial('');
    setListening(true);
    ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, continuous: false, addsPunctuation: false });
  }
  const stop = () => ExpoSpeechRecognitionModule.stop(); // ends and delivers the final result
  const cancel = () => { sent.current = true; ExpoSpeechRecognitionModule.abort(); setListening(false); setPartial(''); };

  return { listening, partial, error, setError, start, stop, cancel };
}
