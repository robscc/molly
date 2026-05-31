import type { ParsedSource, ProviderId } from "./types.js";

/**
 * Parse a skill source string and identify the provider.
 *
 * Supported formats:
 * - local: ./my-skill, /absolute/path, my-skill (default to local if in .molly/skills)
 * - github: github:owner/repo/skill-path, https://github.com/owner/repo/...
 * - gitlab: gitlab:owner/repo/skill-path, https://gitlab.com/owner/repo/...
 * - clawhub: clawhub:skill-name, https://clawhub.ai/skill-name
 * - skillsh: skillsh:skill-name, https://skill.sh/skill-name
 * - http: https://example.com/skill.zip, https://example.com/skill.tar.gz
 */
export function parseSource(source: string): ParsedSource {
  const raw = source;

  // Check for explicit provider prefix (e.g., "github:owner/repo")
  const prefixMatch = source.match(/^([a-z]+):(.+)$/);
  if (prefixMatch) {
    const [, provider, path] = prefixMatch;
    if (isValidProvider(provider)) {
      // For github, gitlab, and skillsh, parse owner/repo/path from the shorthand
      if (provider === "github" || provider === "gitlab") {
        const pathParts = path.trim().split("/");
        if (pathParts.length >= 2) {
          return {
            provider,
            params: {
              owner: pathParts[0],
              repo: pathParts[1],
              path: pathParts.slice(2).join("/") || "",
              branch: "main",
            },
            raw,
          };
        }
      }
      // For skillsh, parse owner/repo/name from the shorthand
      if (provider === "skillsh") {
        const pathParts = path.trim().split("/");
        if (pathParts.length >= 3) {
          return {
            provider,
            params: {
              owner: pathParts[0],
              repo: pathParts[1],
              name: pathParts[2],
            },
            raw,
          };
        }
      }
      // For clawhub, parse owner/name from the shorthand
      if (provider === "clawhub") {
        const pathParts = path.trim().split("/");
        if (pathParts.length >= 2) {
          return {
            provider,
            params: {
              owner: pathParts[0],
              name: pathParts[1],
              version: pathParts[2] || "latest",
            },
            raw,
          };
        }
      }
      // For http, use the path as the URL
      if (provider === "http") {
        const urlStr = path.trim();
        try {
          const url = new URL(urlStr);
          return {
            provider,
            params: {
              url: urlStr,
              filename: url.pathname.split("/").pop() || "skill.zip",
            },
            raw,
          };
        } catch {
          // If it's not a valid URL, just use it as-is
          return {
            provider,
            params: { url: urlStr },
            raw,
          };
        }
      }
      return {
        provider,
        params: { path: path.trim() },
        raw,
      };
    }
  }

  // Check for URLs
  if (source.startsWith("http://") || source.startsWith("https://")) {
    try {
      const url = new URL(source);

      // GitHub
      if (url.hostname === "github.com" || url.hostname.endsWith(".github.com")) {
        const pathParts = url.pathname.split("/").filter(Boolean);
        if (pathParts.length >= 2) {
          return {
            provider: "github",
            params: {
              owner: pathParts[0],
              repo: pathParts[1],
              path: pathParts.slice(2).join("/") || "",
              branch: extractBranch(url) || "main",
            },
            raw,
          };
        }
      }

      // GitLab
      if (url.hostname === "gitlab.com" || url.hostname.endsWith(".gitlab.com")) {
        const pathParts = url.pathname.split("/").filter(Boolean);
        if (pathParts.length >= 2) {
          return {
            provider: "gitlab",
            params: {
              owner: pathParts[0],
              repo: pathParts[1],
              path: pathParts.slice(2).join("/") || "",
              branch: extractBranch(url) || "main",
            },
            raw,
          };
        }
      }

      // ClawhHub
      if (url.hostname === "clawhub.ai" || url.hostname.endsWith(".clawhub.ai")) {
        const pathParts = url.pathname.split("/").filter(Boolean);
        return {
          provider: "clawhub",
          params: {
            owner: pathParts[0] || "",
            name: pathParts[1] || "",
            version: pathParts[2] || "latest",
          },
          raw,
        };
      }

      // Skill.sh (also matches skills.sh, www.skills.sh, etc.)
      if (
        url.hostname === "skill.sh" ||
        url.hostname.endsWith(".skill.sh") ||
        url.hostname === "skills.sh" ||
        url.hostname.endsWith(".skills.sh")
      ) {
        const pathParts = url.pathname.split("/").filter(Boolean);
        return {
          provider: "skillsh",
          params: {
            owner: pathParts[0] || "",
            repo: pathParts[1] || "",
            name: pathParts[2] || "",
            version: pathParts[3] || "latest",
          },
          raw,
        };
      }

      // Generic HTTP (for zip/tar.gz downloads)
      if (url.pathname.match(/\.(zip|tar\.gz|tgz)$/i)) {
        return {
          provider: "http",
          params: {
            url: source,
            filename: url.pathname.split("/").pop() || "skill.zip",
          },
          raw,
        };
      }

      // Fallback: treat as HTTP if it looks like a downloadable URL
      return {
        provider: "http",
        params: { url: source },
        raw,
      };
    } catch {
      // Invalid URL, continue to next checks
    }
  }

  // Check for local paths
  if (
    source.startsWith("./") ||
    source.startsWith("../") ||
    source.startsWith("/") ||
    source.startsWith("~")
  ) {
    return {
      provider: "local",
      params: { path: source },
      raw,
    };
  }

  // Check if it's a simple name (could be local skill or clawhub)
  // Default to local if it looks like a directory name
  if (/^[a-z0-9-_]+$/i.test(source)) {
    return {
      provider: "local",
      params: { path: source },
      raw,
    };
  }

  // Fallback: treat as local
  return {
    provider: "local",
    params: { path: source },
    raw,
  };
}

function isValidProvider(provider: string): provider is ProviderId {
  return ["local", "github", "gitlab", "clawhub", "skillsh", "http"].includes(provider);
}

function extractBranch(url: URL): string | null {
  const pathParts = url.pathname.split("/");
  const treeIndex = pathParts.indexOf("tree");
  if (treeIndex !== -1 && pathParts[treeIndex + 1]) {
    return pathParts[treeIndex + 1];
  }
  return null;
}

/**
 * Convert a parsed source back to a string.
 */
export function stringifySource(parsed: ParsedSource): string {
  return parsed.raw;
}

/**
 * Check if a source string is valid.
 */
export function isValidSource(source: string): boolean {
  try {
    parseSource(source);
    return true;
  } catch {
    return false;
  }
}
