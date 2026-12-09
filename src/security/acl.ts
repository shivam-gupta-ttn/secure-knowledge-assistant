import type { DocMeta, Team } from "../types.js";

/** Documents tagged with this team are visible to every key. */
export const PUBLIC_TEAM = "all";

/** Teams whose documents a given key team may read: its own plus the shared "all" set. */
export function visibleTeams(team: Team): Set<string> {
  return new Set([team.toLowerCase(), PUBLIC_TEAM]);
}

/**
 * The single access decision in the system. Everything that returns document content
 * (search, section lookup, source listing) must pass through this predicate, server-side.
 */
export function canAccess(team: Team, doc: Pick<DocMeta, "team" | "searchable">): boolean {
  return doc.searchable && visibleTeams(team).has(doc.team.toLowerCase());
}

export function accessFilter(team: Team): <T extends Pick<DocMeta, "team" | "searchable">>(d: T) => boolean {
  return (d) => canAccess(team, d);
}
