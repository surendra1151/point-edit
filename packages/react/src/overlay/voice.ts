/**
 * Voice, loaded on first use so the overlay stays small: listening with the
 * browser's Web Speech recognition and speaking with its speech synthesis.
 *
 * Privacy note: Chrome's recognition sends audio to Google. A server-side
 * Whisper option is planned for teams that need to avoid that.
 */

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type RecognitionCtor = new () => Recognition;

export function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type Listening = { stop: () => void; abort: () => void };

/** Starts recognition; `onText` gets the running transcript, `onEnd` fires once it stops for any reason. */
export function listen(onText: (text: string) => void, onEnd: () => void, onError: (message: string) => void): Listening | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;
  const r = new Ctor();
  r.lang = navigator.language || "en-US";
  r.interimResults = true;
  r.continuous = false;
  r.onresult = (e) =>
    onText(
      Array.from(e.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(""),
    );
  r.onerror = (e) => onError(e.error === "not-allowed" ? "Microphone access was blocked." : `Voice error: ${e.error}`);
  r.onend = onEnd;
  r.start();
  return { stop: () => r.stop(), abort: () => r.abort() };
}

/** Captions keep tags and file locations; read aloud they are noise. */
export function speakable(text: string): string {
  return text
    .replace(/\s*·\s*[\w./-]+\.[jt]sx?:\d+(:\d+)?/g, "")
    .replace(/\s*<\w+>/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Speaks a short line, replacing anything still being spoken. */
export function speak(text: string): void {
  if (typeof speechSynthesis === "undefined") return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(speakable(text));
  utterance.lang = navigator.language || "en-US";
  utterance.rate = 1.05;
  speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}
