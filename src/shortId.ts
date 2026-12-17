/** Preserve human revision labels and keep full hashes in data and link targets. */
export const shortId = (text: string) =>
  text.replace(/\b[0-9a-f]{40}(?:[0-9a-f]{24})?\b/gi, (id) => id.slice(0, 7));
