import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_CHARS = 2000;
const DEFAULT_VOICE = "aura-2-thalia-en";

export const TTS_VOICES = [
  { id: "aura-2-thalia-en", label: "Thalia" },
  { id: "aura-2-apollo-en", label: "Apollo" },
  { id: "aura-2-athena-en", label: "Athena" },
  { id: "aura-2-zeus-en", label: "Zeus" },
  { id: "aura-2-helena-en", label: "Helena" },
  { id: "aura-2-orion-en", label: "Orion" },
  { id: "aura-2-andromeda-en", label: "Andromeda" },
  { id: "aura-2-arcas-en", label: "Arcas" },
  { id: "aura-2-harmonia-en", label: "Harmonia" },
  { id: "aura-2-odysseus-en", label: "Odysseus" },
] as const;

export type TtsVoiceId = (typeof TTS_VOICES)[number]["id"];

const VOICE_IDS = new Set<string>(TTS_VOICES.map((voice) => voice.id));

let envLoaded = false;

export function loadDotEnv() {
  if (envLoaded) return;
  envLoaded = true;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
    path.resolve(here, "../../../.env"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const text = readFileSync(file, "utf8");
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        let value = trimmed.slice(eq + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (key && process.env[key] === undefined) process.env[key] = value;
      }
      return;
    } catch {
      // Try the next candidate.
    }
  }
}

export function resolveTtsVoice(value: string | null | undefined): TtsVoiceId {
  if (value && VOICE_IDS.has(value)) return value as TtsVoiceId;
  return DEFAULT_VOICE;
}

export function deepgramKey(): string | null {
  loadDotEnv();
  const key = process.env.DEEPGRAM_API_KEY?.trim();
  return key || null;
}

export function tavilyKey(): string | null {
  loadDotEnv();
  const key = process.env.TAVILY_API_KEY?.trim();
  return key || null;
}

export type SpeakResult = {
  audioBase64: string;
  mimeType: string;
};

export async function speakText(text: string, voice: string): Promise<SpeakResult> {
  const key = deepgramKey();
  if (!key) throw new Error("Deepgram is not configured.");

  const trimmed = text.trim();
  if (!trimmed) throw new Error("Nothing to speak.");
  const payload = trimmed.length > MAX_CHARS ? `${trimmed.slice(0, MAX_CHARS - 1)}…` : trimmed;
  const model = resolveTtsVoice(voice);

  const url = new URL("https://api.deepgram.com/v1/speak");
  url.searchParams.set("model", model);
  url.searchParams.set("encoding", "mp3");

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Token ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: payload }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail.trim() || `Deepgram speak failed (${response.status}).`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  return {
    audioBase64: buffer.toString("base64"),
    mimeType: "audio/mpeg",
  };
}
