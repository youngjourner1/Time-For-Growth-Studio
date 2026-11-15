export type OpenRouterModelOption = {
  id: string;
  name: string;
};

export function parseOpenAiCompatibleModelCatalog(payload: unknown): OpenRouterModelOption[] {
  if (!isRecord(payload) || !Array.isArray(payload["data"])) {
    throw new Error("The provider returned an invalid model catalog.");
  }

  const seen = new Set<string>();
  return payload["data"]
    .flatMap((value): OpenRouterModelOption[] => {
      if (!isRecord(value)) return [];
      const id = typeof value["id"] === "string" ? value["id"].trim() : "";
      if (!id || seen.has(id)) return [];
      const name =
        typeof value["name"] === "string" && value["name"].trim() ? value["name"].trim() : id;
      seen.add(id);
      return [{ id, name }];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseOpenRouterModelCatalog(payload: unknown): OpenRouterModelOption[] {
  return parseOpenRouterCatalog(payload, "text");
}

export function parseOpenRouterImageModelCatalog(payload: unknown): OpenRouterModelOption[] {
  return parseOpenRouterCatalog(payload, "image");
}

export function parseOpenRouterAudioModelCatalog(payload: unknown): OpenRouterModelOption[] {
  return parseOpenRouterCatalog(payload, "audio");
}

function parseOpenRouterCatalog(
  payload: unknown,
  outputModality: "text" | "image" | "audio",
): OpenRouterModelOption[] {
  if (!isRecord(payload) || !Array.isArray(payload["data"])) {
    throw new Error("OpenRouter returned an invalid model catalog.");
  }

  const seen = new Set<string>();
  return payload["data"]
    .flatMap((value): OpenRouterModelOption[] => {
      if (!isRecord(value)) return [];

      const id = typeof value["id"] === "string" ? value["id"] : "";
      const name = typeof value["name"] === "string" ? value["name"] : id;
      if (!id || seen.has(id)) return [];

      const architecture = isRecord(value["architecture"]) ? value["architecture"] : null;
      const inputModalities = architecture?.["input_modalities"];
      const outputModalities = architecture?.["output_modalities"];
      if (!Array.isArray(outputModalities) || !outputModalities.includes(outputModality)) return [];
      if (outputModality === "audio" && !outputModalities.includes("text")) return [];
      if (
        outputModality === "text" &&
        Array.isArray(inputModalities) &&
        !inputModalities.includes("text")
      ) {
        return [];
      }

      seen.add(id);
      return [{ id, name }];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
