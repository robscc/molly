import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { skillRegistry } from '../registry.js';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('skillRegistry', () => {
  let testDir: string;
  let prevDataDir: string | undefined;

  beforeEach(async () => {
    testDir = join(tmpdir(), `molly-registry-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await mkdir(testDir, { recursive: true });
    // Isolate the registry singleton to this test's dir (no ./data pollution / races).
    prevDataDir = process.env.MOLLY_DATA_DIR;
    process.env.MOLLY_DATA_DIR = testDir;
    await skillRegistry.clear();
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
    if (prevDataDir === undefined) delete process.env.MOLLY_DATA_DIR;
    else process.env.MOLLY_DATA_DIR = prevDataDir;
  });

  describe('register', () => {
    it('registers a new skill', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/path/to/skill',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const skill = await skillRegistry.get('test-skill');
      expect(skill).toBeDefined();
      expect(skill?.name).toBe('test-skill');
      expect(skill?.version).toBe('1.0.0');
    });

    it('updates existing skill', async () => {
      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/path/to/skill',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'test-skill',
        version: '2.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: '/path/to/skill',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const skill = await skillRegistry.get('test-skill');
      expect(skill?.version).toBe('2.0.0');
    });
  });

  describe('get', () => {
    it('returns skill by name', async () => {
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

      const skill = await skillRegistry.get('test-skill');
      expect(skill?.name).toBe('test-skill');
      expect(skill?.provider).toBe('github');
    });

    it('returns undefined for non-existent skill', async () => {
      const skill = await skillRegistry.get('nonexistent');
      expect(skill).toBeUndefined();
    });
  });

  describe('getAll', () => {
    it('returns all registered skills', async () => {
      await skillRegistry.register({
        name: 'skill1',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill1',
        path: '/path1',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'skill2',
        version: '2.0.0',
        provider: 'github',
        source: 'github:user/repo/skill2',
        path: '/path2',
        enabled: false,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const skills = await skillRegistry.getAll();
      expect(skills).toHaveLength(2);
      expect(skills.map(s => s.name).sort()).toEqual(['skill1', 'skill2']);
    });

    it('returns empty array when no skills', async () => {
      const skills = await skillRegistry.getAll();
      expect(skills).toEqual([]);
    });
  });

  describe('getByProvider', () => {
    it('returns skills by provider', async () => {
      await skillRegistry.register({
        name: 'local-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:local-skill',
        path: '/path1',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'github-skill',
        version: '1.0.0',
        provider: 'github',
        source: 'github:user/repo/skill',
        path: '/path2',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const localSkills = await skillRegistry.getByProvider('local');
      expect(localSkills).toHaveLength(1);
      expect(localSkills[0].name).toBe('local-skill');

      const githubSkills = await skillRegistry.getByProvider('github');
      expect(githubSkills).toHaveLength(1);
      expect(githubSkills[0].name).toBe('github-skill');
    });
  });

  describe('enable/disable', () => {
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

      await skillRegistry.enable('test-skill');
      const skill = await skillRegistry.get('test-skill');
      expect(skill?.enabled).toBe(true);
    });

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

      await skillRegistry.disable('test-skill');
      const skill = await skillRegistry.get('test-skill');
      expect(skill?.enabled).toBe(false);
    });

    it('does nothing for non-existent skill', async () => {
      await expect(skillRegistry.enable('nonexistent')).resolves.not.toThrow();
      await expect(skillRegistry.disable('nonexistent')).resolves.not.toThrow();
    });
  });

  describe('getEnabled', () => {
    it('returns only enabled skills', async () => {
      await skillRegistry.register({
        name: 'enabled-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:enabled-skill',
        path: '/path1',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'disabled-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:disabled-skill',
        path: '/path2',
        enabled: false,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const enabled = await skillRegistry.getEnabled();
      expect(enabled).toHaveLength(1);
      expect(enabled[0].name).toBe('enabled-skill');
    });
  });

  describe('unregister', () => {
    it('removes a skill from registry', async () => {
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

      await skillRegistry.unregister('test-skill');
      const skill = await skillRegistry.get('test-skill');
      expect(skill).toBeUndefined();
    });

    it('does nothing for non-existent skill', async () => {
      await expect(skillRegistry.unregister('nonexistent')).resolves.not.toThrow();
    });
  });

  describe('has', () => {
    it('returns true for registered skill', async () => {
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

      expect(await skillRegistry.has('test-skill')).toBe(true);
    });

    it('returns false for non-existent skill', async () => {
      expect(await skillRegistry.has('nonexistent')).toBe(false);
    });
  });

  describe('update', () => {
    it('updates skill metadata', async () => {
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

      await skillRegistry.update('test-skill', {
        version: '2.0.0',
        path: '/new/path'
      });

      const skill = await skillRegistry.get('test-skill');
      expect(skill?.version).toBe('2.0.0');
      expect(skill?.path).toBe('/new/path');
    });

    it('does nothing for non-existent skill', async () => {
      await expect(
        skillRegistry.update('nonexistent', { version: '2.0.0' })
      ).resolves.not.toThrow();
    });
  });
});
