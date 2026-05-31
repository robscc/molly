/**
 * Permission Engine — document-level access control for Wiki entries.
 *
 * Permission model:
 *   - public:      Anyone can read
 *   - internal:    Authenticated local users (default)
 *   - restricted:  Only explicitly listed readers/roles
 *   - private:     Owner only, invisible to others
 *
 * Reader/Writer specs support:
 *   - "@role-name"  — matches any session with that role
 *   - "user:id"     — matches a specific user ID
 *   - "*"           — wildcard (matches anyone)
 */
import type { PermissionConfig, SessionIdentity, WikiEntry } from "./types.js";

/**
 * Check if a session identity matches a reader/writer spec.
 *
 * Spec formats:
 *   "@role"    → session has this role
 *   "user:id"  → session userId matches
 *   "*"        → matches anyone
 */
export function matchesSpec(spec: string, identity: SessionIdentity): boolean {
  if (spec === "*") return true;

  if (spec.startsWith("@")) {
    const role = spec.slice(1);
    return identity.roles.includes(role);
  }

  if (spec.startsWith("user:")) {
    const userId = spec.slice(5);
    return identity.userId === userId;
  }

  // Fallback: treat as role name
  return identity.roles.includes(spec);
}

/**
 * Check if a session can read a document.
 */
export function canRead(doc: PermissionConfig, identity: SessionIdentity): boolean {
  switch (doc.level) {
    case "public":
      return true;

    case "private":
      // Only owner can read
      if (doc.owner && identity.userId === doc.owner) return true;
      // Owner role always reads
      if (identity.roles.includes("owner")) return true;
      return false;

    case "restricted":
      // Check readers list
      if (!doc.readers || doc.readers.length === 0) {
        // No readers specified → only owner
        if (doc.owner && identity.userId === doc.owner) return true;
        if (identity.roles.includes("owner")) return true;
        return false;
      }
      // Check if any spec matches
      if (doc.readers.some((spec) => matchesSpec(spec, identity))) return true;
      // Owner can always read
      if (identity.roles.includes("owner")) return true;
      if (doc.owner && identity.userId === doc.owner) return true;
      return false;

    case "internal":
    default:
      // Any authenticated session can read
      return true;
  }
}

/**
 * Check if a session can write to a document.
 */
export function canWrite(doc: PermissionConfig, identity: SessionIdentity): boolean {
  // Owner can always write
  if (identity.roles.includes("owner")) return true;
  if (doc.owner && identity.userId === doc.owner) return true;

  // Check writers list
  if (doc.writers && doc.writers.length > 0) {
    return doc.writers.some((spec) => matchesSpec(spec, identity));
  }

  // No explicit writers → only owner
  return false;
}

/**
 * Filter wiki entries by read permission for a given session.
 */
export function filterByPermission(
  entries: WikiEntry[],
  identity: SessionIdentity,
): WikiEntry[] {
  return entries.filter((entry) => canRead(entry.permission, identity));
}

/**
 * Resolve session identity from channel and config.
 */
export function resolveSessionIdentity(
  channel: SessionIdentity["channel"],
  userId?: string,
  roleConfig?: Record<string, string[]>,
): SessionIdentity {
  const roles: string[] = [];

  if (channel === "cli") {
    roles.push("owner");
  }

  // Look up role mapping
  if (roleConfig && userId) {
    const userKey = `user:${userId}`;
    if (roleConfig[userKey]) {
      roles.push(...roleConfig[userKey]);
    }
    // Also check direct userId mapping
    if (roleConfig[userId]) {
      roles.push(...roleConfig[userId]);
    }
  }

  // Channel-level defaults
  if (roles.length === 0 && channel === "dingtalk") {
    roles.push("member");
  }
  if (roles.length === 0 && channel === "api") {
    roles.push("api-user");
  }

  return { channel, userId, roles: [...new Set(roles)] };
}
