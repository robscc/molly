import type {
  SkillManifest,
  SkillListItem,
  ListOptions,
  SearchOptions,
  DownloadedSkill,
  UpdateInfo,
  ParsedSource,
} from "../types.js";

/**
 * Provider configuration (credentials, base URLs, etc.)
 */
export interface ProviderConfig {
  enabled?: boolean;
  auth?: Record<string, string>;
  baseUrl?: string;
  [key: string]: any;
}

/**
 * Base interface for all skill providers.
 */
export interface SkillProvider {
  /**
   * Unique provider identifier.
   */
  readonly id: string;

  /**
   * Human-readable provider name.
   */
  readonly name: string;

  /**
   * Check if this provider can handle the given source.
   */
  canHandle(source: ParsedSource): boolean;

  /**
   * List available skills from this provider.
   */
  list?(options?: ListOptions): Promise<SkillListItem[]>;

  /**
   * Search for skills matching the query.
   */
  search?(options: SearchOptions): Promise<SkillListItem[]>;

  /**
   * Get manifest for a specific skill.
   */
  getManifest(source: ParsedSource): Promise<SkillManifest>;

  /**
   * Download a skill.
   */
  download(source: ParsedSource, version?: string): Promise<DownloadedSkill>;

  /**
   * Check for updates to an installed skill.
   */
  checkUpdate?(installed: { source: string; version: string }): Promise<UpdateInfo | null>;

  /**
   * Configure provider (set credentials, base URL, etc.)
   */
  configure?(config: ProviderConfig): Promise<void>;

  /**
   * Get current provider configuration.
   */
  getConfig?(): Promise<ProviderConfig>;

  /**
   * Verify provider credentials/connectivity.
   */
  verify?(): Promise<boolean>;
}

/**
 * Error thrown when a provider operation fails.
 */
export class ProviderError extends Error {
  constructor(
    public readonly providerId: string,
    message: string,
    public readonly cause?: Error
  ) {
    super(`[${providerId}] ${message}`);
    this.name = "ProviderError";
  }
}

/**
 * Error thrown when a skill is not found.
 */
export class SkillNotFoundError extends ProviderError {
  constructor(providerId: string, skillName: string) {
    super(providerId, `Skill not found: ${skillName}`);
    this.name = "SkillNotFoundError";
  }
}

/**
 * Error thrown when authentication is required.
 */
export class AuthenticationRequiredError extends ProviderError {
  constructor(providerId: string) {
    super(providerId, "Authentication required");
    this.name = "AuthenticationRequiredError";
  }
}
