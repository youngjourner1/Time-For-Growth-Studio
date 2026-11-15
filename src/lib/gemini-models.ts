export type GeminiModelOption = {
  id: string;
  name: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseGeminiModelCatalog(payload: unknown): GeminiModelOption[] {
  if (!isRecord(payload) || !Array.isArray(payload["models"])) {
    throw new Error("Google Gemini returned an invalid model catalog.");
  }

  const seen = new Set<string>();
  return payload["models"]
    .flatMap((value): GeminiModelOption[] => {
      if (!isRecord(value)) return [];
      const rawName = typeof value["name"] === "string" ? value["name"] : "";
      const supportedMethods = value["supportedGenerationMethods"];
      if (
        !rawName ||
        !Array.isArray(supportedMethods) ||
        !supportedMethods.includes("generateContent")
      ) {
        return [];
      }

      const id = rawName.replace(/^models\//, "");
      if (!id || seen.has(id)) return [];
      const name = typeof value["displayName"] === "string" ? value["displayName"] : id;
      seen.add(id);
      return [{ id, name }];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
