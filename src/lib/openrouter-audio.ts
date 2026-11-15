export type OpenRouterAudioResult = {
  audio: Uint8Array;
  transcript: string;
};

function audioChunksFromSseEvent(
  event: string,
  audioChunks: string[],
  transcriptChunks: string[],
): number {
  let encodedAudioLength = 0;
  for (const line of event.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;

    let chunk: unknown;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new Error("OpenRouter returned malformed audio stream data.");
    }

    if (!chunk || typeof chunk !== "object" || Array.isArray(chunk)) continue;
    const chunkRecord = chunk as Record<string, unknown>;
    if (chunkRecord["error"])
      throw new Error("OpenRouter reported an error during audio generation.");
    const choices = chunkRecord["choices"];
    if (!Array.isArray(choices)) continue;
    const first = choices[0];
    if (!first || typeof first !== "object" || Array.isArray(first)) continue;
    const delta = (first as Record<string, unknown>)["delta"];
    if (!delta || typeof delta !== "object" || Array.isArray(delta)) continue;
    const audio = (delta as Record<string, unknown>)["audio"];
    if (!audio || typeof audio !== "object" || Array.isArray(audio)) continue;
    const audioRecord = audio as Record<string, unknown>;
    if (typeof audioRecord["data"] === "string") {
      audioChunks.push(audioRecord["data"]);
      encodedAudioLength += audioRecord["data"].length;
    }
    if (typeof audioRecord["transcript"] === "string") {
      transcriptChunks.push(audioRecord["transcript"]);
    }
  }
  return encodedAudioLength;
}

export async function collectOpenRouterAudio(
  response: Response,
  maxBytes = 50 * 1024 * 1024,
): Promise<OpenRouterAudioResult> {
  if (!response.body) throw new Error("OpenRouter returned an empty audio stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const audioChunks: string[] = [];
  const transcriptChunks: string[] = [];
  let buffer = "";
  let encodedAudioLength = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) {
        encodedAudioLength += audioChunksFromSseEvent(event, audioChunks, transcriptChunks);
      }

      if (encodedAudioLength > Math.ceil((maxBytes * 4) / 3) + 8) {
        await reader.cancel();
        throw new Error("Generated audio exceeded the allowed file size.");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      encodedAudioLength += audioChunksFromSseEvent(buffer, audioChunks, transcriptChunks);
    }
  } finally {
    reader.releaseLock();
  }

  const base64 = audioChunks.join("");
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 === 1) {
    throw new Error("OpenRouter did not return valid audio data.");
  }

  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error("OpenRouter returned invalid audio data.");
  }
  if (!binary.length || binary.length > maxBytes) {
    throw new Error("Generated audio exceeded the allowed file size.");
  }

  const audio = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) audio[index] = binary.charCodeAt(index);
  if (
    audio.length < 12 ||
    String.fromCharCode(...audio.subarray(0, 4)) !== "RIFF" ||
    String.fromCharCode(...audio.subarray(8, 12)) !== "WAVE"
  ) {
    throw new Error("OpenRouter returned audio that is not a valid WAV file.");
  }

  return { audio, transcript: transcriptChunks.join("") };
}
