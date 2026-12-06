const INTERNAL_ASSET_PREFIX = "storage://generated-assets/";
const STORAGE_OBJECT_PREFIXES = [
  "/storage/v1/object/sign/generated-assets/",
  "/storage/v1/object/public/generated-assets/",
];

export function resolveOwnedAssetStoragePath(
  reference: string,
  supabaseOrigin: string,
  userId: string,
  projectId: string,
): string | null {
  let objectPath: string | null = null;
  if (reference.startsWith(INTERNAL_ASSET_PREFIX)) {
    objectPath = reference.slice(INTERNAL_ASSET_PREFIX.length);
  } else {
    try {
      const url = new URL(reference);
      if (url.origin !== supabaseOrigin) return null;
      const prefix = STORAGE_OBJECT_PREFIXES.find((candidate) =>
        url.pathname.startsWith(candidate),
      );
      if (!prefix) return null;
      objectPath = decodeURIComponent(url.pathname.slice(prefix.length));
    } catch {
      return null;
    }
  }

  if (
    !objectPath ||
    objectPath.includes("..") ||
    objectPath.includes("\\") ||
    objectPath.includes("\0") ||
    !objectPath.startsWith(`${userId}/${projectId}/`)
  ) {
    return null;
  }
  return objectPath;
}
