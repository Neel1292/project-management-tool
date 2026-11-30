/**
 * Deterministic retention policy for a member's active sign-in sessions.
 *
 * A newly issued token must survive its own session-cap enforcement, even
 * when two sessions share the same millisecond timestamp. This pure selector
 * is shared by the MongoDB repository and unit tests.
 */
export interface SessionActivity {
  id: string;
  lastSeenAt: string;
  createdAt: string;
}

export function sessionIdsToEvict<T extends SessionActivity>(
  sessions: readonly T[],
  maxSessions: number,
  keepSessionId?: string,
): string[] {
  if (!Number.isSafeInteger(maxSessions) || maxSessions <= 0) return [];
  if (sessions.length <= maxSessions) return [];

  // Protect the token returned by the current login. Remaining sessions sort
  // by recency, then creation time, then id for a reproducible tie-breaker.
  const ranked = [...sessions].sort((a, b) => {
    if (keepSessionId) {
      if (a.id === keepSessionId) return -1;
      if (b.id === keepSessionId) return 1;
    }
    const lastSeen = Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
    if (lastSeen !== 0) return lastSeen;
    const created = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (created !== 0) return created;
    return a.id.localeCompare(b.id);
  });

  return ranked.slice(maxSessions).map((session) => session.id);
}
