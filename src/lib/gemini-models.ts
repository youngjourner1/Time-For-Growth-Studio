export type GeminiModelOption = {
  id: string;
  name: string;
};

export const GEMINI_IMAGE_MODELS: GeminiModelOption[] = [
  { id: "gemini-nano-banana-2.1", name: "Nano Banana 2.1" },
  { id: "gemini-3.1-flash-lite-image", name: "Gemini 3.1 Flash Lite Image" },
  { id: "gemini-3.1-flash-image", name: "Gemini 3.1 Flash Image" },
  { id: "gemini-3-pro-image", name: "Gemini 3 Pro Image" },
  { id: "gemini-2.5-flash-image", name: "Gemini 2.5 Flash Image" },
];

export const GEMINI_TTS_MODELS: GeminiModelOption[] = [
  { id: "gemini-3.8-flash-tts", name: "Gemini 3.8 Flash TTS" },
  { id: "gemini-3.8-flash-lite-tts", name: "Gemini 3.8 Flash Lite TTS" },
];

export const GEMINI_TTS_VOICES = [
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Leda",
  "Orus",
  "Aoede",
  "Callirrhoe",
  "Autonoe",
  "Enceladus",
  "Iapetus",
  "Umbriel",
  "Algieba",
  "Despina",
  "Erinome",
  "Algenib",
  "Rasalgethi",
  "Laomedeia",
  "Achernar",
  "Alnilam",
  "Schedar",
  "Gacrux",
  "Pulcherrima",
  "Achird",
  "Zubenelgenubi",
  "Vindemiatrix",
  "Sadachbia",
  "Sadaltager",
  "Sulafat",
] as const;

export const GEMINI_MUSIC_MODELS: GeminiModelOption[] = [
  { id: "lyria-3-clip-preview", name: "Lyria 3 Clip Preview" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseCatalog(payload: unknown): GeminiModelOption[] {
  if (!isRecord(payload) || !Array.isArray(payload["models"])) {
    throw new Error("Google Gemini returned an invalid model catalog.");
  }

  const seen = new Set<string>();
  return payload["models"]
    .flatMap((value): GeminiModelOption[] => {
      if (!isRecord(value)) return [];
      const rawName = typeof value["name"] === "string" ? value["name"] : "";
      if (!rawName) return [];

      const id = rawName.replace(/^models\//, "");
      if (!id || seen.has(id)) return [];
      const name = typeof value["displayName"] === "string" ? value["displayName"] : id;
      seen.add(id);
      return [{ id, name }];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function supportsMethod(payload: unknown, id: string, method: string): boolean {
  if (!isRecord(payload)) return false;
  const methods = payload["supportedGenerationMethods"];
  return (
    (Array.isArray(methods) && methods.includes(method)) || (methods === undefined && id.length > 0)
  );
}

export function parseGeminiModelCatalog(payload: unknown): GeminiModelOption[] {
  const models = parseCatalog(payload);
  if (!isRecord(payload) || !Array.isArray(payload["models"])) return [];
  const source = new Map<string, unknown>();
  for (const item of payload["models"]) {
    if (isRecord(item) && typeof item["name"] === "string") {
      source.set(item["name"].replace(/^models\//, ""), item);
    }
  }
  return models.filter((model) =>
    supportsMethod(source.get(model.id), model.id, "generateContent"),
  );
}

export function parseGeminiImageModelCatalog(payload: unknown): GeminiModelOption[] {
  const models = parseCatalog(payload);
  if (!isRecord(payload) || !Array.isArray(payload["models"])) return [];
  const source = new Map<string, unknown>();
  for (const item of payload["models"]) {
    if (isRecord(item) && typeof item["name"] === "string") {
      source.set(item["name"].replace(/^models\//, ""), item);
    }
  }
  return models.filter((model) => {
    if (!/image|imagen|nano-banana/i.test(model.id)) return false;
    return (
      supportsMethod(source.get(model.id), model.id, "generateContent") ||
      supportsMethod(source.get(model.id), model.id, "predict")
    );
  });
}

export function parseGeminiTtsModelCatalog(payload: unknown): GeminiModelOption[] {
  return parseCatalog(payload).filter((model) => /(?:^|[-_])tts(?:$|[-_])/i.test(model.id));
}
