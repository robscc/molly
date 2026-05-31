import type { SkillProvider, ProviderConfig } from "./types.js";
import type { ParsedSource, ProviderId } from "../types.js";
import { ProviderError } from "./types.js";

/**
 * Registry for managing skill providers.
 */
class ProviderRegistry {
  private providers = new Map<string, SkillProvider>();
  private configs = new Map<string, ProviderConfig>();

  /**
   * Register a provider.
   */
  register(provider: SkillProvider): void {
    this.providers.set(provider.id, provider);
  }

  /**
   * Unregister a provider.
   */
  unregister(providerId: string): void {
    this.providers.delete(providerId);
  }

  /**
   * Get a provider by ID.
   */
  get(providerId: string): SkillProvider | undefined {
    return this.providers.get(providerId);
  }

  /**
   * Get provider for a parsed source.
   */
  getForSource(source: ParsedSource): SkillProvider {
    const provider = this.providers.get(source.provider);
    if (!provider) {
      throw new ProviderError(
        source.provider,
        `No provider registered for: ${source.provider}`
      );
    }
    if (!provider.canHandle(source)) {
      throw new ProviderError(
        source.provider,
        `Provider ${source.provider} cannot handle source: ${source.raw}`
      );
    }
    return provider;
  }

  /**
   * List all registered providers.
   */
  list(): SkillProvider[] {
    return Array.from(this.providers.values());
  }

  /**
   * List provider IDs.
   */
  listIds(): string[] {
    return Array.from(this.providers.keys());
  }

  /**
   * Check if a provider is registered.
   */
  has(providerId: string): boolean {
    return this.providers.has(providerId);
  }

  /**
   * Configure a provider.
   */
  async configure(providerId: string, config: ProviderConfig): Promise<void> {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new ProviderError(providerId, `Provider not registered: ${providerId}`);
    }
    this.configs.set(providerId, config);
    if (provider.configure) {
      await provider.configure(config);
    }
  }

  /**
   * Get configuration for a provider.
   */
  async getConfig(providerId: string): Promise<ProviderConfig | undefined> {
    const provider = this.providers.get(providerId);
    if (provider?.getConfig) {
      return await provider.getConfig();
    }
    return this.configs.get(providerId);
  }

  /**
   * Clear all providers and configs.
   */
  clear(): void {
    this.providers.clear();
    this.configs.clear();
  }
}

// Singleton instance
export const providerRegistry = new ProviderRegistry();

/**
 * Initialize default providers.
 */
export async function initializeProviders(): Promise<void> {
  // Import and register providers
  const { LocalProvider } = await import("./local.js");
  const { GitHubProvider } = await import("./github.js");
  const { GitLabProvider } = await import("./gitlab.js");
  const { ClawhHubProvider } = await import("./clawhub.js");
  const { SkillShProvider } = await import("./skillsh.js");
  const { HttpProvider } = await import("./http.js");

  providerRegistry.register(new LocalProvider());
  const githubProvider = new GitHubProvider();
  providerRegistry.register(githubProvider);
  providerRegistry.register(new GitLabProvider());
  providerRegistry.register(new ClawhHubProvider());
  const skillshProvider = new SkillShProvider();
  providerRegistry.register(skillshProvider);
  providerRegistry.register(new HttpProvider());

  // Read GitHub token from molly.config.json or GITHUB_TOKEN env var and configure providers
  try {
    const { readFile } = await import("node:fs/promises");
    const configContent = await readFile("molly.config.json", "utf-8");
    const config = JSON.parse(configContent);
    const githubToken = config.github?.token || process.env.GITHUB_TOKEN;

    if (githubToken) {
      await githubProvider.configure({ auth: { token: githubToken } });
      await skillshProvider.configure({ auth: { token: githubToken } });
    }
  } catch {
    // Config file not found or invalid, check env var
    const githubToken = process.env.GITHUB_TOKEN;
    if (githubToken) {
      await githubProvider.configure({ auth: { token: githubToken } });
      await skillshProvider.configure({ auth: { token: githubToken } });
    }
  }
}
