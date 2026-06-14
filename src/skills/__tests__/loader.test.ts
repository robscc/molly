import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadSkills, loadSkillContent, loadAllSkillContents, getInstalledManifest } from '../loader.js';
import { skillRegistry } from '../registry.js';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('loader', () => {
  let testDir: string;
  let prevDataDir: string | undefined;

  beforeEach(async () => {
    testDir = join(tmpdir(), `molly-loader-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await mkdir(testDir, { recursive: true });
    // Isolate the registry singleton to this test's dir so concurrent test
    // workers don't race on a shared on-disk registry (and never touch ./data).
    prevDataDir = process.env.MOLLY_DATA_DIR;
    process.env.MOLLY_DATA_DIR = testDir;
    await skillRegistry.clear();
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
    if (prevDataDir === undefined) delete process.env.MOLLY_DATA_DIR;
    else process.env.MOLLY_DATA_DIR = prevDataDir;
  });

  describe('loadSkills', () => {
    it('loads paths of enabled skills', async () => {
      const skill1Dir = join(testDir, 'skill1');
      await mkdir(skill1Dir);
      await writeFile(join(skill1Dir, 'skill.md'), '---\nname: skill1\n---\nContent');

      const skill2Dir = join(testDir, 'skill2');
      await mkdir(skill2Dir);
      await writeFile(join(skill2Dir, 'skill.md'), '---\nname: skill2\n---\nContent');

      await skillRegistry.register({
        name: 'skill1',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill1',
        path: skill1Dir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'skill2',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill2',
        path: skill2Dir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const paths = await loadSkills();
      expect(paths).toHaveLength(2);
      expect(paths.sort()).toEqual([skill1Dir, skill2Dir].sort());
    });

    it('excludes disabled skills', async () => {
      const enabledDir = join(testDir, 'enabled');
      await mkdir(enabledDir);
      await writeFile(join(enabledDir, 'skill.md'), '---\nname: enabled\n---\nContent');

      const disabledDir = join(testDir, 'disabled');
      await mkdir(disabledDir);
      await writeFile(join(disabledDir, 'skill.md'), '---\nname: disabled\n---\nContent');

      await skillRegistry.register({
        name: 'enabled',
        version: '1.0.0',
        provider: 'local',
        source: 'local:enabled',
        path: enabledDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'disabled',
        version: '1.0.0',
        provider: 'local',
        source: 'local:disabled',
        path: disabledDir,
        enabled: false,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const paths = await loadSkills();
      expect(paths).toHaveLength(1);
      expect(paths[0]).toBe(enabledDir);
    });

    it('skips skills without skill.md', async () => {
      const validDir = join(testDir, 'valid');
      await mkdir(validDir);
      await writeFile(join(validDir, 'skill.md'), '---\nname: valid\n---\nContent');

      const invalidDir = join(testDir, 'invalid');
      await mkdir(invalidDir);
      // No skill.md

      await skillRegistry.register({
        name: 'valid',
        version: '1.0.0',
        provider: 'local',
        source: 'local:valid',
        path: validDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'invalid',
        version: '1.0.0',
        provider: 'local',
        source: 'local:invalid',
        path: invalidDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const paths = await loadSkills();
      expect(paths).toHaveLength(1);
      expect(paths[0]).toBe(validDir);
    });

    it('returns empty array when no skills', async () => {
      const paths = await loadSkills();
      expect(paths).toEqual([]);
    });
  });

  describe('loadSkillContent', () => {
    it('loads content from skill.md', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);
      const content = '---\nname: test-skill\n---\n# Test Skill\n\nContent here';
      await writeFile(join(skillDir, 'skill.md'), content);

      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: skillDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const loaded = await loadSkillContent('test-skill');
      expect(loaded).toBe(content);
    });

    it('returns null for disabled skill', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);
      await writeFile(join(skillDir, 'skill.md'), '---\nname: test\n---\nContent');

      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: skillDir,
        enabled: false,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const loaded = await loadSkillContent('test-skill');
      expect(loaded).toBeNull();
    });

    it('returns null for non-existent skill', async () => {
      const loaded = await loadSkillContent('nonexistent');
      expect(loaded).toBeNull();
    });

    it('returns null when skill.md missing', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);

      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: skillDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const loaded = await loadSkillContent('test-skill');
      expect(loaded).toBeNull();
    });
  });

  describe('loadAllSkillContents', () => {
    it('loads content from all enabled skills', async () => {
      const skill1Dir = join(testDir, 'skill1');
      await mkdir(skill1Dir);
      const content1 = '---\nname: skill1\n---\nContent 1';
      await writeFile(join(skill1Dir, 'skill.md'), content1);

      const skill2Dir = join(testDir, 'skill2');
      await mkdir(skill2Dir);
      const content2 = '---\nname: skill2\n---\nContent 2';
      await writeFile(join(skill2Dir, 'skill.md'), content2);

      await skillRegistry.register({
        name: 'skill1',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill1',
        path: skill1Dir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'skill2',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill2',
        path: skill2Dir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const contents = await loadAllSkillContents();
      expect(contents.size).toBe(2);
      expect(contents.get('skill1')).toBe(content1);
      expect(contents.get('skill2')).toBe(content2);
    });

    it('excludes disabled skills', async () => {
      const enabledDir = join(testDir, 'enabled');
      await mkdir(enabledDir);
      await writeFile(join(enabledDir, 'skill.md'), '---\nname: enabled\n---\nContent');

      const disabledDir = join(testDir, 'disabled');
      await mkdir(disabledDir);
      await writeFile(join(disabledDir, 'skill.md'), '---\nname: disabled\n---\nContent');

      await skillRegistry.register({
        name: 'enabled',
        version: '1.0.0',
        provider: 'local',
        source: 'local:enabled',
        path: enabledDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await skillRegistry.register({
        name: 'disabled',
        version: '1.0.0',
        provider: 'local',
        source: 'local:disabled',
        path: disabledDir,
        enabled: false,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const contents = await loadAllSkillContents();
      expect(contents.size).toBe(1);
      expect(contents.has('enabled')).toBe(true);
      expect(contents.has('disabled')).toBe(false);
    });
  });

  describe('getInstalledManifest', () => {
    it('returns manifest from installed skill', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);
      await writeFile(
        join(skillDir, 'skill.md'),
        `---
name: test-skill
version: 1.0.0
description: Test skill
tags: [test]
---
Content`
      );

      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: skillDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const manifest = await getInstalledManifest('test-skill');
      expect(manifest).toBeDefined();
      expect(manifest?.name).toBe('test-skill');
      expect(manifest?.version).toBe('1.0.0');
      expect(manifest?.description).toBe('Test skill');
      expect(manifest?.tags).toEqual(['test']);
    });

    it('returns null for non-existent skill', async () => {
      const manifest = await getInstalledManifest('nonexistent');
      expect(manifest).toBeNull();
    });

    it('returns null when skill.md missing', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);

      await skillRegistry.register({
        name: 'test-skill',
        version: '1.0.0',
        provider: 'local',
        source: 'local:test-skill',
        path: skillDir,
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const manifest = await getInstalledManifest('test-skill');
      expect(manifest).toBeNull();
    });
  });
});
