import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Volume2 } from 'lucide-react';

interface Dictation {
  lang: string;
  start: () => void;
  abort: () => void;
  stop: () => void;
  onresult: (event: { results: { transcript: string }[][] }) => void;
  onerror: () => void;
  onend: () => void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Dictation;
  webkitSpeechRecognition?: new () => Dictation;
};
export function Dictate({ onText }: { onText: (text: string) => void }) {
  const engine = useRef<Dictation | null>(null);
  const [busy, set] = useState(false);
  const [error, fail] = useState(false);
  useEffect(
    () => () => {
      engine.current?.abort();
    },
    [],
  );
  const Recognition =
    (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition;
  if (!Recognition || !window.isSecureContext) return null;
  return (
    <>
      <button
        type="button"
        aria-label={busy ? 'Stop dictation' : 'Dictate message'}
        aria-pressed={busy}
        onClick={() => {
          if (busy) {
            engine.current?.stop();
            return;
          }
          try {
            const speech = new Recognition();
            engine.current = speech;
            speech.lang = navigator.language;
            fail(false);
            speech.onresult = (e) => onText(e.results[0][0].transcript.slice(0, 4000));
            speech.onerror = () => {
              fail(true);
              set(false);
            };
            speech.onend = () => set(false);
            speech.start();
            set(true);
          } catch {
            fail(true);
            set(false);
          }
        }}
      >
        {busy ? <Square size={14} /> : <Mic size={19} />}
      </button>
      {error && (
        <small role="alert" className="dictation-error">
          Dictation unavailable
        </small>
      )}
    </>
  );
}
export function ReadAloud({ text }: { text: string }) {
  const [speaking, set] = useState(false);
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  useEffect(
    () => () => {
      if (current.current) window.speechSynthesis?.cancel();
    },
    [],
  );
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return null;
  return (
    <button
      aria-label={speaking ? 'Stop reading' : 'Read aloud'}
      onClick={() => {
        window.speechSynthesis.cancel();
        if (speaking) {
          set(false);
          current.current = null;
          return;
        }
        const line = new SpeechSynthesisUtterance(text);
        current.current = line;
        line.onend = line.onerror = () => {
          set(false);
          current.current = null;
        };
        window.speechSynthesis.speak(line);
        set(true);
      }}
    >
      {speaking ? <Square size={13} /> : <Volume2 size={16} />}
    </button>
  );
}
