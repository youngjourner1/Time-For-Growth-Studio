export type GeneratedImage = {
  bytes: Uint8Array;
  contentType: "image/png" | "image/jpeg" | "image/webp";
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readImagePayload(payload: unknown): GeneratedImage | null {
  const body = asRecord(payload);
  if (!body) return null;
  const firstData = asRecord(Array.isArray(body["data"]) ? body["data"][0] : undefined);
  const outputImage = asRecord(body["output_image"]);
  const choices = Array.isArray(body["choices"]) ? body["choices"] : [];
  const firstChoice = asRecord(choices[0]);
  const message = asRecord(firstChoice?.["message"]);
  const parts = Array.isArray(message?.["content"]) ? message["content"] : [];
  const firstImage = asRecord(
    Array.isArray(message?.["images"]) ? message["images"][0] : undefined,
  );
  const imagePart = parts.find((part) => asRecord(part)?.["type"] === "image_url");
  const candidate =
    firstData?.["b64_json"] ??
    firstData?.["url"] ??
    outputImage?.["data"] ??
    asRecord(firstImage?.["image_url"])?.["url"] ??
    asRecord(asRecord(imagePart)?.["image_url"])?.["url"];

  if (typeof candidate !== "string") return null;
  let contentType: GeneratedImage["contentType"] = "image/png";
  let base64: string;
  const dataUri = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(candidate);
  if (dataUri) {
    const mediaType = dataUri[1];
    const encodedImage = dataUri[2];
    if (mediaType !== "image/png" && mediaType !== "image/jpeg" && mediaType !== "image/webp") {
      return null;
    }
    if (!encodedImage) return null;
    contentType = mediaType;
    base64 = encodedImage.replace(/\s/g, "");
  } else if (firstData?.["b64_json"] === candidate || outputImage?.["data"] === candidate) {
    const mime =
      firstData?.["media_type"] ??
      firstData?.["mime_type"] ??
      outputImage?.["mime_type"] ??
      outputImage?.["mimeType"];
    if (mime === "image/jpeg" || mime === "image/webp" || mime === "image/png") {
      contentType = mime;
    }
    base64 = candidate.replace(/\s/g, "");
  } else {
    // Do not fetch arbitrary provider-returned URLs: that could create an SSRF proxy.
    return null;
  }

  if (!base64 || base64.length > 14 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return null;
  }
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) return null;

  const png =
    bytes.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp =
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  if (
    !(contentType === "image/png" && png) &&
    !(contentType === "image/jpeg" && jpeg) &&
    !(contentType === "image/webp" && webp)
  ) {
    return null;
  }
  return { bytes, contentType };
}
