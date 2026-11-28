/** Preserve PostgreSQL microseconds: JS Date would truncate the page boundary. */
export function encodeClaimCursor(row: { id: string; cursorCreatedAt: string }): string {
  return Buffer.from(JSON.stringify({ id: row.id, createdAt: row.cursorCreatedAt })).toString("base64url");
}

export function decodeClaimCursor(value: string): { id: string; createdAt: string } | null {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > 512) return null;
    const cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (
      typeof cursor?.id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id) ||
      typeof cursor.createdAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.createdAt) ||
      !Number.isFinite(Date.parse(cursor.createdAt)) ||
      new Date(cursor.createdAt).toISOString().slice(0, 19) !== cursor.createdAt.slice(0, 19)
    ) return null;
    return { id: cursor.id, createdAt: cursor.createdAt };
  } catch {
    return null;
  }
}

/** Search references literally rather than interpreting SQL LIKE wildcards. */
export function claimSearchPattern(search: string): string {
  return `%${search.trim().replace(/[\\%_]/g, "\\$&")}%`;
}
