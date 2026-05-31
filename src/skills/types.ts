/**
 * Skill management system types
 */

export type ProviderId = "local" | "github" | "gitlab" | "clawhub" | "skillsh" | "http";

export interface SkillManifest {
  name: string;
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  dependencies?: string[];
  requiredTools?: string[];
  config?: Record<string, any>;
}

export interface SkillFile {
  path: string;
  content: string | Buffer;
}

export interface InstalledSkill {
  name: string;
  version: string;
  provider: ProviderId;
  source: string;
  path: string;
  enabled: boolean;
  installedAt: string;
  updatedAt: string;
  checksum?: string;
}

export interface ParsedSource {
  provider: ProviderId;
  params: Record<string, string>;
  raw: string;
}

export interface SkillListItem extends SkillManifest {
  downloads?: number;
  rating?: number;
  source: string;
}

export interface UpdateInfo {
  name: string;
  currentVersion: string;
  latestVersion: string;
  changelog?: string;
}

export interface DownloadedSkill {
  files: SkillFile[];
  manifest: SkillManifest;
  checksum: string;
}

export interface ListOptions {
  category?: string;
  tags?: string[];
  limit?: number;
  offset?: number;
}

export interface SearchOptions {
  query: string;
  limit?: number;
}
