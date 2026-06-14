import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installSkill, uninstallSkill, updateSkill, enableSkill, disableSkill } from '../installer.js';
import { skillRegistry } from '../registry.js';
import { providerRegistry } from '../providers/index.js';
import { mkdir, rm, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Mock providers
const mockLocalProvider = {
  id: 'local',
  canHandle: vi.fn(() => true),
  getManifest: vi.fn(),
  download: vi.fn()
};

const mockGitHubProvider = {
  id: 'github',
  canHandle: vi.fn(() => true),
  getManifest: vi.fn(),
  download: vi.fn(),
  checkUpdate: vi.fn()
};

describe('installer', () => {
  let testDir: string;
  let prevDataDir: string | undefined;

  beforeEach(async () => {
    testDir = join(tmpdir(), `molly-installer-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await mkdir(testDir, { recursive: true });
    // Isolate the registry singleton to this test's dir (no ./data pollution / races).
    prevDataDir = process.env.MOLLY_DATA_DIR;
    process.env.MOLLY_DATA_DIR = testDir;
    await skillRegistry.clear();

    // Register mock providers
    providerRegistry.clear();
    providerRegistry.register(mockLocalProvider as any);
    providerRegistry.register(mockGitHubProvider as any);

    vi.clearAllMocks();
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
    if (prevDataDir === undefined) delete process.env.MOLLY_DATA_DIR;
    else process.env.MOLLY_DATA_DIR = prevDataDir;
  });

  describe('installSkill', () => {
    it('installs a skill from local source', async () => {
      mockLocalProvider.getManifest.mockResolvedValue({
        name: 'test-skill',
        version: '1.0.0',
        description: 'Test skill'
      });

      mockLocalProvider.download.mockResolvedValue({
        files: [
          { path: 'skill.md', content: '---\nname: test-skill\n---\nContent' }
        ],
        manifest: {
          name: 'test-skill',
          version: '1.0.0',
          description: 'Test skill'
        },
        checksum: 'abc123'
      });

      const result = await installSkill('local:test-skill');

      expect(result.name).toBe('test-skill');
      expect(result.version).toBe('1.0.0');
      expect(result.provider).toBe('local');
      expect(result.enabled).toBe(true);

      // Verify registered
      const registered = await skillRegistry.get('test-skill');
      expect(registered).toBeDefined();
      expect(registered?.name).toBe('test-skill');
    });

    it('installs a skill from github source', async () => {
      mockGitHubProvider.getManifest.mockResolvedValue({
        name: 'github-skill',
        version: '2.0.0',
        description: 'GitHub skill'
      });

      mockGitHubProvider.download.mockResolvedValue({
        files: [
          { path: 'skill.md', content: '---\nname: github-skill\n---\nContent' }
        ],
        manifest: {
          name: 'github-skill',
          version: '2.0.0',
          description: 'GitHub skill'
        },
        checksum: 'def456'
      });

      const result = await installSkill('github:user/repo/skill');

      expect(result.name).toBe('github-skill');
      expect(result.provider).toBe('github');
    });

    it('throws error when skill already installed with same version', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      mockLocalProvider.getManifest.mockResolvedValue({
        name: 'test-skill',
        version: '1.0.0',
        description: 'Test skill'
      });

      await expect(installSkill('local:test-skill')).rejects.toThrow('already installed');
    });

    it('updates skill when different version', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/old/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      mockLocalProvider.getManifest.mockResolvedValue({
        name: 'test-skill',
        version: '2.0.0',
        description: 'Updated skill'
      });

      mockLocalProvider.download.mockResolvedValue({
        files: [{ path: 'skill.md', content: 'Content' }],
        manifest: { name: 'test-skill', version: '2.0.0' },
        checksum: 'new-checksum'
      });

      const result = await installSkill('local:test-skill');
      expect(result.version).toBe('2.0.0');

      const registered = await skillRegistry.get('test-skill');
      expect(registered?.version).toBe('2.0.0');
    });
  });

  describe('uninstallSkill', () => {
    it('removes skill from registry', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await uninstallSkill('test-skill');

      const skill = await skillRegistry.get('test-skill');
      expect(skill).toBeUndefined();
    });

    it('throws error for non-existent skill', async () => {
      await expect(uninstallSkill('nonexistent')).rejects.toThrow();
    });
  });

  describe('updateSkill', () => {
    it('updates skill to latest version', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'github',
        source: 'github:user/repo/skill',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      mockGitHubProvider.checkUpdate.mockResolvedValue({
        currentVersion: '1.0.0',
        latestVersion: '2.0.0'
      });

      mockGitHubProvider.getManifest.mockResolvedValue({
        name: 'test-skill',
        version: '2.0.0',
        description: 'Updated'
      });

      mockGitHubProvider.download.mockResolvedValue({
        files: [{ path: 'skill.md', content: 'Content' }],
        manifest: { name: 'test-skill', version: '2.0.0' },
        checksum: 'new-checksum'
      });

      const result = await updateSkill('test-skill');
      expect(result.version).toBe('2.0.0');
    });

    it('throws error when no updates available', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'github',
        source: 'github:user/repo/skill',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      mockGitHubProvider.checkUpdate.mockResolvedValue(null);

      await expect(updateSkill('test-skill')).rejects.toThrow('No updates available');
    });

    it('throws error for non-existent skill', async () => {
      await expect(updateSkill('nonexistent')).rejects.toThrow();
    });
  });

  describe('enableSkill', () => {
    it('enables a disabled skill', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/path',
        enabled: false,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await enableSkill('test-skill');

      const skill = await skillRegistry.get('test-skill');
      expect(skill?.enabled).toBe(true);
    });

    it('throws error for non-existent skill', async () => {
      await expect(enableSkill('nonexistent')).rejects.toThrow();
    });
  });

  describe('disableSkill', () => {
    it('disables an enabled skill', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await disableSkill('test-skill');

      const skill = await skillRegistry.get('test-skill');
      expect(skill?.enabled).toBe(false);
    });

    it('throws error for non-existent skill', async () => {
      await expect(disableSkill('nonexistent')).rejects.toThrow();
    });
  });
});
