export type SpeechChoice = { transcript: string; confidence?: number };
export interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  abort(): void;
  onresult: (event: {
    resultIndex?: number;
    results: ArrayLike<{ isFinal: boolean; 0: SpeechChoice; length?: number; [i: number]: SpeechChoice }>;
  }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
}
type Browser = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
export const locales = [
  ['en-IN', 'English'],
  ['hi-IN', 'हिन्दी'],
  ['mr-IN', 'मराठी'],
];

export const speechEngine = () =>
  (window as Browser).SpeechRecognition ?? (window as Browser).webkitSpeechRecognition;
