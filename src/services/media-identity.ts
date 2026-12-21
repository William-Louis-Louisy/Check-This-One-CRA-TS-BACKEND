const sources = {movie:"tmdb", show:"tmdb", youtube:"youtube", podcast:"apple-podcasts"} as const;
type MediaType = keyof typeof sources;

export function mediaIdentity(type: unknown, externalId: unknown, source?: unknown) {
  if (typeof type !== "string" || !Object.prototype.hasOwnProperty.call(sources, type)) {
    throw new Error("Unsupported media type");
  }
  const mediaType = type as MediaType;
  const provider = sources[mediaType];
  if (source !== undefined && source !== provider) throw new Error("Invalid media source");
  if (typeof externalId !== "string" &&
      !(typeof externalId === "number" && Number.isSafeInteger(externalId))) {
    throw new Error("Invalid media ID");
  }
  const id = String(externalId);
  const isTmdb = provider === "tmdb";
  if (provider === "youtube" ? !/^[A-Za-z0-9_-]{1,128}$/.test(id) :
      !/^[1-9][0-9]{0,127}$/.test(id) || (isTmdb && Number(id) > 2147483647)) {
    throw new Error("Invalid media ID");
  }
  return {
    source: provider, type: mediaType, externalId: id,
    key: `${provider}:${type}:${id}`,
    provider_id: isTmdb ? Number(id) : null,
    provider_id_string: isTmdb ? null : id,
  };
}
