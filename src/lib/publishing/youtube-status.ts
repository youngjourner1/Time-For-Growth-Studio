export function buildYoutubeUploadStatus(
  privacyStatus: "private" | "unlisted" | "public",
  publishAt?: string,
  containsSyntheticMedia = false,
) {
  if (publishAt) {
    const parsed = new Date(publishAt);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      throw new Error("Scheduled publish time must be a valid future date and time.");
    }
    return {
      privacyStatus: "private" as const,
      publishAt: parsed.toISOString(),
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia,
    };
  }
  return {
    privacyStatus,
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia,
  };
}
