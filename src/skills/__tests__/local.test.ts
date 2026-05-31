import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { LocalProvider } from '../providers/local.js';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('LocalProvider', () => {
  let provider: LocalProvider;
  let testDir: string;

  beforeEach(async () => {
    testDir = join(tmpdir(), `molly-test-${Date.now()}`);
    await mkdir(testDir, { recursive: true });
    provider = new LocalProvider(testDir);
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
  });

  describe('canHandle', () => {
    it('handles local provider sources', () => {
      expect(provider.canHandle({ provider: 'local', params: { path: './skill' }, raw: './skill' })).toBe(true);
      expect(provider.canHandle({ provider: 'local', params: { path: '/abs/path' }, raw: '/abs/path' })).toBe(true);
      expect(provider.canHandle({ provider: 'local', params: { path: 'my-skill' }, raw: 'my-skill' })).toBe(true);
    });

    it('rejects non-local sources', () => {
      expect(provider.canHandle({ provider: 'github', params: {}, raw: 'github:user/repo' })).toBe(false);
      expect(provider.canHandle({ provider: 'http', params: {}, raw: 'http://example.com' })).toBe(false);
    });
  });

  describe('list', () => {
    it('returns empty array for non-existent directory', async () => {
      const nonExistentProvider = new LocalProvider('/non/existent/path');
      const result = await nonExistentProvider.list();
      expect(result).toEqual([]);
    });

    it('returns empty array for empty directory', async () => {
      const result = await provider.list();
      expect(result).toEqual([]);
    });

    it('lists valid skills', async () => {
      // Create two valid skills
      const skill1Dir = join(testDir, 'skill1');
      await mkdir(skill1Dir);
      await writeFile(
        join(skill1Dir, 'skill.md'),
        `---
name: skill1
version: 1.0.0
description: First skill
tags: [test, first]
---
Content 1`
      );

      const skill2Dir = join(testDir, 'skill2');
      await mkdir(skill2Dir);
      await writeFile(
        join(skill2Dir, 'skill.md'),
        `---
name: skill2
version: 2.0.0
description: Second skill
tags: [test, second]
---
Content 2`
      );

      const result = await provider.list();
      expect(result).toHaveLength(2);
      expect(result.map(s => s.name).sort()).toEqual(['skill1', 'skill2']);
    });

    it('ignores invalid skills', async () => {
      // Create one valid and one invalid skill
      const validDir = join(testDir, 'valid');
      await mkdir(validDir);
      await writeFile(
        join(validDir, 'skill.md'),
        `---
name: valid
version: 1.0.0
description: Valid skill
---
Content`
      );

      const invalidDir = join(testDir, 'invalid');
      await mkdir(invalidDir);
      // No skill.md file

      const result = await provider.list();
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('valid');
    });

    it('applies pagination', async () => {
      // Create 5 skills
      for (let i = 0; i < 5; i++) {
        const dir = join(testDir, `skill${i}`);
        await mkdir(dir);
        await writeFile(
          join(dir, 'skill.md'),
          `---
name: skill${i}
version: 1.0.0
description: Skill ${i}
---
Content`
        );
      }

      const result = await provider.list({ limit: 2, offset: 1 });
      expect(result).toHaveLength(2);
    });

    it('filters by tags', async () => {
      const skill1Dir = join(testDir, 'skill1');
      await mkdir(skill1Dir);
      await writeFile(
        join(skill1Dir, 'skill.md'),
        `---
name: skill1
version: 1.0.0
description: Skill 1
tags: [frontend, react]
---
Content`
      );

      const skill2Dir = join(testDir, 'skill2');
      await mkdir(skill2Dir);
      await writeFile(
        join(skill2Dir, 'skill.md'),
        `---
name: skill2
version: 1.0.0
description: Skill 2
tags: [backend, node]
---
Content`
      );

      const result = await provider.list({ tags: ['frontend'] });
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('skill1');
    });
  });

  describe('getManifest', () => {
    it('reads manifest from skill.md', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);
      await writeFile(
        join(skillDir, 'skill.md'),
        `---
name: test-skill
version: 1.2.3
description: Test skill description
author: Test Author
tags: [test, demo]
dependencies: [dep1, dep2]
requiredTools: [tool1]
---
Skill content`
      );

      const manifest = await provider.getManifest({
        provider: 'local',
        params: { path: 'test-skill' },
        raw: 'test-skill'
      });

      expect(manifest.name).toBe('test-skill');
      expect(manifest.version).toBe('1.2.3');
      expect(manifest.description).toBe('Test skill description');
      expect(manifest.author).toBe('Test Author');
      expect(manifest.tags).toEqual(['test', 'demo']);
      expect(manifest.dependencies).toEqual(['dep1', 'dep2']);
      expect(manifest.requiredTools).toEqual(['tool1']);
    });

    it('reads manifest from manifest.json', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);
      await writeFile(
        join(skillDir, 'manifest.json'),
        JSON.stringify({
          name: 'test-skill',
          version: '2.0.0',
          description: 'Test skill from JSON',
          tags: ['json']
        })
      );

      const manifest = await provider.getManifest({
        provider: 'local',
        params: { path: 'test-skill' },
        raw: 'test-skill'
      });

      expect(manifest.name).toBe('test-skill');
      expect(manifest.version).toBe('2.0.0');
      expect(manifest.description).toBe('Test skill from JSON');
    });

    it('uses directory name as fallback name', async () => {
      const skillDir = join(testDir, 'my-skill-dir');
      await mkdir(skillDir);
      await writeFile(
        join(skillDir, 'skill.md'),
        `---
version: 1.0.0
description: Skill without name
---
Content`
      );

      const manifest = await provider.getManifest({
        provider: 'local',
        params: { path: 'my-skill-dir' },
        raw: 'my-skill-dir'
      });

      expect(manifest.name).toBe('my-skill-dir');
    });

    it('throws error for non-existent skill', async () => {
      await expect(
        provider.getManifest({
          provider: 'local',
          params: { path: 'non-existent' },
          raw: 'non-existent'
        })
      ).rejects.toThrow();
    });
  });

  describe('download', () => {
    it('downloads all files from skill directory', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);
      await writeFile(join(skillDir, 'skill.md'), '---\nname: test\n---\nContent');
      await writeFile(join(skillDir, 'README.md'), '# README');
      await writeFile(join(skillDir, 'config.json'), '{"key": "value"}');

      const result = await provider.download({
        provider: 'local',
        params: { path: 'test-skill' },
        raw: 'test-skill'
      });

      expect(result.files).toHaveLength(3);
      expect(result.files.map(f => f.path).sort()).toEqual([
        'README.md',
        'config.json',
        'skill.md'
      ]);
      expect(result.manifest.name).toBe('test');
      expect(result.checksum).toBeDefined();
    });

    it('downloads nested files', async () => {
      const skillDir = join(testDir, 'test-skill');
      await mkdir(skillDir);
      await writeFile(join(skillDir, 'skill.md'), '---\nname: test\n---\nContent');

      const nestedDir = join(skillDir, 'nested');
      await mkdir(nestedDir);
      await writeFile(join(nestedDir, 'file.txt'), 'Nested content');

      const result = await provider.download({
        provider: 'local',
        params: { path: 'test-skill' },
        raw: 'test-skill'
      });

      expect(result.files).toHaveLength(2);
      expect(result.files.map(f => f.path).sort()).toEqual([
        'nested/file.txt',
        'skill.md'
      ]);
    });
  });

  describe('search', () => {
    beforeEach(async () => {
      const skill1Dir = join(testDir, 'react-components');
      await mkdir(skill1Dir);
      await writeFile(
        join(skill1Dir, 'skill.md'),
        `---
name: react-components
version: 1.0.0
description: React component library
tags: [frontend, react]
---
Content`
      );

      const skill2Dir = join(testDir, 'node-api');
      await mkdir(skill2Dir);
      await writeFile(
        join(skill2Dir, 'skill.md'),
        `---
name: node-api
version: 1.0.0
description: Node.js API utilities
tags: [backend, node]
---
Content`
      );
    });

    it('searches by name', async () => {
      const result = await provider.search({ query: 'react' });
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('react-components');
    });

    it('searches by description', async () => {
      const result = await provider.search({ query: 'API' });
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('node-api');
    });

    it('searches by tags', async () => {
      const result = await provider.search({ query: 'frontend' });
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('react-components');
    });

    it('returns empty array for no matches', async () => {
      const result = await provider.search({ query: 'nonexistent' });
      expect(result).toEqual([]);
    });
  });

  describe('checkUpdate', () => {
    it('always returns null for local skills', async () => {
      const result = await provider.checkUpdate({ source: 'test-skill', version: '1.0.0' });
      expect(result).toBeNull();
    });
  });
});
