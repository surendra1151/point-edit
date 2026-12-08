import { useCallback, useEffect, useRef, useState } from "react";
import type { Listening } from "./voice";

/**
 * Push-to-talk. The transcript fills the command bar so it can be checked
 * before sending; nothing is sent by voice alone. Recognition code loads on the
 * first press. Not available in Firefox, so callers hide the mic when
 * `supported` is false.
 */
export function useSpeech(onTranscript: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef<Listening | null>(null);
  // Set while the module loads: a release before it arrives cancels the start.
  const wanted = useRef(false);
  const callback = useRef(onTranscript);
  callback.current = onTranscript;
  const w = typeof window === "undefined" ? null : (window as unknown as Record<string, unknown>);
  const supported = !!w && !!(w.SpeechRecognition ?? w.webkitSpeechRecognition);

  const stop = useCallback(() => {
    wanted.current = false;
    session.current?.stop();
  }, []);

  const start = useCallback(() => {
    if (wanted.current || session.current) return;
    wanted.current = true;
    setError(null);
    setListening(true);
    void import("./voice").then((voice) => {
      if (!wanted.current) {
        setListening(false);
        return;
      }
      session.current = voice.listen(
        (text) => callback.current(text),
        () => {
          session.current = null;
          wanted.current = false;
          setListening(false);
        },
        setError,
      );
      if (!session.current) setListening(false);
    });
  }, []);

  useEffect(() => () => session.current?.abort(), []);

  return { supported, listening, error, start, stop };
}

/** Speaks a line through the lazily loaded voice module. */
export function say(text: string): void {
  void import("./voice").then((voice) => voice.speak(text));
}

export function hush(): void {
  void import("./voice").then((voice) => voice.stopSpeaking());
}
