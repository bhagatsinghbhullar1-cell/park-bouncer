import { logger } from "./logger";
import type { OccupancyState } from "./parkStore";

const DEFAULT_VISION_MODEL = "deepseek/deepseek-v4.1-flash";
const DEFAULT_TTS_MODEL = "openai/gpt-audio-mini";

const VISION_INSTRUCTION =
  "Examine the supplied camera image and determine whether a toy car or vehicle is physically occupying the marked parking rectangle. Ignore objects outside the marked rectangle. Return one of three statuses: occupied, free or uncertain. Return a confidence score. If you cannot clearly determine occupancy, return uncertain. Respond ONLY with valid JSON in this exact shape: {\"status\": \"occupied\" | \"free\" | \"uncertain\", \"confidence\": 0.95}.";

const PROFANE_BOUNCER_LINES = [
  "HEY! HEY! MOVE YOUR CAR OUT OF THIS SPOT BEFORE I COME RIGHT OUT OF THIS CAMERA! SOMEONE BOOKED THIS!",
  "WHOA, HOLD ON THERE, PAL! THIS SPOT IS RESERVED! BACK IT UP BEFORE THE TOW TRUCK SHOWS UP!",
  "EXCUSE ME?! DID YOU MISS THE GIANT SIGN?! THIS PARKING SPOT IS TAKEN — KEEP IT ROLLING!",
  "OI! HANDS OFF THE ASPHALT! SOMEBODY ALREADY RESERVED THIS SPACE — MOVE IT ALONG, CHAMP!",
  "NICE TRY, SPEED RACER! THIS SPOT BELONGS TO SOMEONE ELSE! TIME TO FIND ANOTHER PARKING SPACE!",
];

const POLITE_BOUNCER_LINES = [
  "Excuse me! This parking spot is currently reserved. Please move your vehicle to an available space.",
  "Heads up, driver! Someone has already booked this spot. Kindly vacate the space right away.",
  "Attention! This parking space is reserved for another guest. Please move along.",
  "Hold on there! This spot is taken. Please pull out so the reservation holder can park.",
];

const ttsAudioCache = new Map<string, { audioBase64: string; mimeType: string }>();

export function getOpenRouterConfig() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() || "";
  const visionModel = process.env.OPENROUTER_VISION_MODEL?.trim() || DEFAULT_VISION_MODEL;
  const ttsModel = process.env.OPENROUTER_TTS_MODEL?.trim() || DEFAULT_TTS_MODEL;

  return {
    configured: apiKey.length > 0,
    apiKey,
    visionModel,
    ttsModel,
    missingSecrets: apiKey.length > 0 ? [] : ["OPENROUTER_API_KEY"],
  };
}

export function pickRandomBouncerLine(profanityMode: boolean): string {
  const pool = profanityMode ? PROFANE_BOUNCER_LINES : POLITE_BOUNCER_LINES;
  return pool[Math.floor(Math.random() * pool.length)];
}

function parseVisionJson(content: string): { status: OccupancyState; confidence: number } | null {
  const trimmed = content.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  const jsonStart = candidate.indexOf("{");
  const jsonEnd = candidate.lastIndexOf("}");
  if (jsonStart === -1 || jsonEnd === -1 || jsonEnd <= jsonStart) {
    return null;
  }

  try {
    const parsed = JSON.parse(candidate.slice(jsonStart, jsonEnd + 1)) as {
      status?: string;
      confidence?: number;
    };
    const normalized = String(parsed.status || "").toLowerCase().trim();
    const status: OccupancyState =
      normalized === "occupied" || normalized === "free" || normalized === "uncertain"
        ? normalized
        : "uncertain";
    const rawConf = typeof parsed.confidence === "number" ? parsed.confidence : 0.5;
    const confidence = Math.max(0, Math.min(1, rawConf));
    return { status, confidence };
  } catch {
    return null;
  }
}

export async function analyzeParkingImageWithOpenRouter(imageBase64: string): Promise<{
  rawStatus: OccupancyState;
  confidence: number;
  missingApiKey: boolean;
  error: string | null;
}> {
  const config = getOpenRouterConfig();

  if (!config.configured) {
    return {
      rawStatus: "uncertain",
      confidence: 0,
      missingApiKey: true,
      error: "OPENROUTER_API_KEY is missing in Replit Secrets. Add it to enable live AI vision.",
    };
  }

  const dataUrl = imageBase64.startsWith("data:")
    ? imageBase64
    : `data:image/jpeg;base64,${imageBase64}`;

  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://park-bouncer.replit.app",
        "X-Title": "PARK BOUNCER",
      },
      body: JSON.stringify({
        model: config.visionModel,
        temperature: 0.1,
        max_tokens: 400,
        reasoning: { enabled: false },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: VISION_INSTRUCTION },
              {
                type: "image_url",
                image_url: {
                  url: dataUrl,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      logger.warn(
        { status: response.status, model: config.visionModel, body: errText.slice(0, 300) },
        "OpenRouter vision request failed",
      );
      return {
        rawStatus: "uncertain",
        confidence: 0,
        missingApiKey: false,
        error: `OpenRouter vision error (${response.status}): ${errText.slice(0, 160)}`,
      };
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null; reasoning?: string | null } }>;
    };
    const msg = data.choices?.[0]?.message;
    const text = msg?.content?.trim() || msg?.reasoning?.trim() || "";
    const parsed = parseVisionJson(text);

    if (!parsed) {
      logger.warn({ text: text.slice(0, 200) }, "Unable to parse OpenRouter vision JSON");
      return {
        rawStatus: "uncertain",
        confidence: 0,
        missingApiKey: false,
        error: "Vision model returned an unparseable response; holding current state.",
      };
    }

    return {
      rawStatus: parsed.status,
      confidence: parsed.confidence,
      missingApiKey: false,
      error: null,
    };
  } catch (err) {
    logger.error({ err }, "OpenRouter vision call threw an error");
    return {
      rawStatus: "uncertain",
      confidence: 0,
      missingApiKey: false,
      error: err instanceof Error ? err.message : "Network error calling OpenRouter vision API",
    };
  }
}

export async function synthesizeBouncerSpeech(
  profanityMode: boolean,
  customLine?: string,
): Promise<{
  line: string;
  audioBase64: string | null;
  mimeType: string | null;
  cached: boolean;
  fallbackToBrowserTts: boolean;
  missingApiKey: boolean;
  providerError: string | null;
}> {
  const line = customLine?.trim() || pickRandomBouncerLine(profanityMode);
  const config = getOpenRouterConfig();

  if (!config.configured) {
    return {
      line,
      audioBase64: null,
      mimeType: null,
      cached: false,
      fallbackToBrowserTts: true,
      missingApiKey: true,
      providerError: "OPENROUTER_API_KEY is missing in Replit Secrets; using browser speech fallback.",
    };
  }

  const cacheKey = `${config.ttsModel}::${line}`;
  const cachedEntry = ttsAudioCache.get(cacheKey);
  if (cachedEntry) {
    return {
      line,
      audioBase64: cachedEntry.audioBase64,
      mimeType: cachedEntry.mimeType,
      cached: true,
      fallbackToBrowserTts: false,
      missingApiKey: false,
      providerError: null,
    };
  }

  try {
    // 1. Try OpenRouter /audio/speech endpoint first
    const speechRes = await fetch("https://openrouter.ai/api/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://park-bouncer.replit.app",
        "X-Title": "PARK BOUNCER",
      },
      body: JSON.stringify({
        model: config.ttsModel,
        voice: "onyx",
        input: line,
        response_format: "mp3",
      }),
    });

    if (speechRes.ok) {
      const arrayBuffer = await speechRes.arrayBuffer();
      const audioBase64 = Buffer.from(arrayBuffer).toString("base64");
      const mimeType = speechRes.headers.get("content-type") || "audio/mpeg";
      ttsAudioCache.set(cacheKey, { audioBase64, mimeType });
      return {
        line,
        audioBase64,
        mimeType,
        cached: false,
        fallbackToBrowserTts: false,
        missingApiKey: false,
        providerError: null,
      };
    }

function pcm16ToWavBase64(pcmBuffers: Buffer[], sampleRate = 24000, numChannels = 1, bitsPerSample = 16): string {
  const pcmData = Buffer.concat(pcmBuffers);
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]).toString("base64");
}

    // 2. Fallback to OpenRouter chat/completions streaming audio output (required by openai/gpt-audio-mini)
    const chatAudioRes = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://park-bouncer.replit.app",
        "X-Title": "PARK BOUNCER",
      },
      body: JSON.stringify({
        model: config.ttsModel,
        stream: true,
        modalities: ["text", "audio"],
        audio: { voice: "onyx", format: "pcm16" },
        messages: [
          {
            role: "system",
            content:
              "You are a theatrical, comedic, deep-voiced parking lot security guard making a playful loudspeaker announcement to a driver who parked in a reserved spot. Speak ONLY the exact line the user provides, word for word, with a deep, booming, funny voice. Do not add extra commentary.",
          },
          {
            role: "user",
            content: `Read this announcement aloud: ${line}`,
          },
        ],
      }),
    });

    if (chatAudioRes.ok && chatAudioRes.body) {
      const text = await chatAudioRes.text();
      const pcmChunks: Buffer[] = [];
      for (const rawLine of text.split("\n")) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("data:")) continue;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === "[DONE]") continue;
        try {
          const parsed = JSON.parse(dataStr) as {
            choices?: Array<{ delta?: { audio?: { data?: string } } }>;
          };
          const chunkB64 = parsed.choices?.[0]?.delta?.audio?.data;
          if (chunkB64) {
            pcmChunks.push(Buffer.from(chunkB64, "base64"));
          }
        } catch {
          // ignore non-JSON SSE keepalive lines
        }
      }

      if (pcmChunks.length > 0) {
        const audioBase64 = pcm16ToWavBase64(pcmChunks);
        const mimeType = "audio/wav";
        ttsAudioCache.set(cacheKey, { audioBase64, mimeType });
        return {
          line,
          audioBase64,
          mimeType,
          cached: false,
          fallbackToBrowserTts: false,
          missingApiKey: false,
          providerError: null,
        };
      }
    }

    const errText = await chatAudioRes.text().catch(() => "");
    logger.warn(
      { status: chatAudioRes.status, model: config.ttsModel, body: errText.slice(0, 300) },
      "OpenRouter audio synthesis failed; falling back to browser speech",
    );
    return {
      line,
      audioBase64: null,
      mimeType: null,
      cached: false,
      fallbackToBrowserTts: true,
      missingApiKey: false,
      providerError: `OpenRouter TTS (${chatAudioRes.status}): ${errText.slice(0, 140)}`,
    };
  } catch (err) {
    logger.error({ err }, "OpenRouter TTS call threw an error");
    return {
      line,
      audioBase64: null,
      mimeType: null,
      cached: false,
      fallbackToBrowserTts: true,
      missingApiKey: false,
      providerError: err instanceof Error ? err.message : "Network error calling OpenRouter TTS",
    };
  }
}
