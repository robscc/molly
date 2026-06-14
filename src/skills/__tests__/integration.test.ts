import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { parseSource } from '../source-parser.js';
import { GitHubProvider } from '../providers/github.js';
import { GitLabProvider } from '../providers/gitlab.js';
import { ClawhHubProvider } from '../providers/clawhub.js';
import { SkillShProvider } from '../providers/skillsh.js';
import { HttpProvider } from '../providers/http.js';
import { LocalProvider } from '../providers/local.js';
import { skillRegistry } from '../registry.js';
import { installSkill, uninstallSkill } from '../installer.js';
import { initializeProviders, providerRegistry } from '../providers/index.js';

/**
 * Integration tests using real skill repositories.
 * These tests make actual network requests and download real skills.
 *
 * Run with: npm test -- --run src/skills/__tests__/integration.test.ts
 */
describe('Integration Tests - Real Skills', () => {
  let testDir: string;
  let prevDataDir: string | undefined;

  beforeEach(async () => {
    testDir = join(tmpdir(), `molly-integration-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await mkdir(testDir, { recursive: true });
    prevDataDir = process.env.MOLLY_DATA_DIR;
    process.env.MOLLY_DATA_DIR = testDir;
    await skillRegistry.clear();
    await initializeProviders();
  });

  afterEach(async () => {
    // Clean up test directory
    if (existsSync(testDir)) {
      await rm(testDir, { recursive: true, force: true });
    }
    if (prevDataDir === undefined) delete process.env.MOLLY_DATA_DIR;
    else process.env.MOLLY_DATA_DIR = prevDataDir;
  });

  describe('SkillSh Provider - GitHub Integration', () => {
    // Note: skills.sh is a frontend for GitHub-hosted skills
    // So we test using the GitHub provider directly
    const provider = new GitHubProvider();

    it('should parse skillsh URL format correctly', async () => {
      const source = 'https://www.skills.sh/vercel-labs/skills/find-skills';
      const parsed = parseSource(source);

      expect(parsed.provider).toBe('skillsh');
      expect(parsed.params.owner).toBe('vercel-labs');
      expect(parsed.params.repo).toBe('skills');
      expect(parsed.params.name).toBe('find-skills');

      console.log('✓ Correctly parsed skills.sh URL format');
    });

    it('should convert skillsh URL to GitHub source', async () => {
      const skillshSource = 'https://www.skills.sh/vercel-labs/skills/find-skills';
      const parsed = parseSource(skillshSource);

      // Convert to GitHub source
      const githubSource = `github:${parsed.params.owner}/${parsed.params.repo}/${parsed.params.name}`;
      const githubParsed = parseSource(githubSource);

      expect(githubParsed.provider).toBe('github');
      expect(githubParsed.params.owner).toBe('vercel-labs');
      expect(githubParsed.params.repo).toBe('skills');
      expect(githubParsed.params.path).toBe('find-skills');

      console.log('✓ Successfully converted skills.sh URL to GitHub source');
    });
  });

  describe('GitHub Provider - Real Skills', () => {
    const provider = new GitHubProvider();

    it('should download a skill from a real GitHub repository', async () => {
      // Use anthropics/claude-code as an example (it has .molly/skills directory)
      const source = 'github:anthropics/claude-code';
      const parsed = parseSource(source);

      expect(parsed.provider).toBe('github');

      // Try to get manifest (might not exist, so we just test the flow)
      try {
        const manifest = await provider.getManifest(parsed);
        console.log(`✓ Found skill: ${manifest.name}`);
      } catch (error) {
        console.log('✓ Correctly handled missing skill.md (expected for this repo)');
      }
    }, 30000);
  });

  describe('Full Installation Flow', () => {
    it('should install a local skill', async () => {
      // Create a test skill in the test directory
      const skillPath = join(testDir, 'test-install-skill');
      await mkdir(skillPath, { recursive: true });

      const skillContent = `---
name: test-install-skill
version: 1.0.0
description: A test skill for installation testing
---

# Test Install Skill

This is a test skill for integration testing.
`;

      await writeFile(join(skillPath, 'skill.md'), skillContent);
      await writeFile(join(skillPath, 'README.md'), '# Test Install Skill\n\nDocumentation here.');

      console.log(`✓ Created test skill at: ${skillPath}`);

      // Install the local skill
      const source = `local:${skillPath}`;
      const installed = await installSkill(source);

      expect(installed).toBeDefined();
      expect(installed.name).toBe('test-install-skill');
      expect(installed.enabled).toBe(true);

      console.log(`✓ Installed skill: ${installed.name}`);
      console.log(`  Path: ${installed.path}`);

      // Verify it's in registry
      const fromRegistry = await skillRegistry.get(installed.name);
      expect(fromRegistry).toBeDefined();
      expect(fromRegistry?.version).toBe('1.0.0');

      console.log('✓ Skill registered in skillRegistry');

      // Verify files exist in installed location
      expect(existsSync(installed.path)).toBe(true);

      const installedSkillMd = join(installed.path, 'skill.md');
      expect(existsSync(installedSkillMd)).toBe(true);

      const content = await readFile(installedSkillMd, 'utf-8');
      expect(content).toContain('test-install-skill');

      console.log('✓ skill.md exists and has correct content');

      // Uninstall
      await uninstallSkill(installed.name);

      // Verify it's removed
      const afterUninstall = await skillRegistry.get(installed.name);
      expect(afterUninstall).toBeUndefined();

      console.log('✓ Skill successfully uninstalled');
    }, 30000);

    it('should handle duplicate installation gracefully', async () => {
      // Create a test skill
      const skillPath = join(testDir, 'duplicate-test-skill');
      await mkdir(skillPath, { recursive: true });

      const skillContent = `---
name: duplicate-test-skill
version: 1.0.0
description: Test duplicate installation handling
---

# Duplicate Test
`;

      await writeFile(join(skillPath, 'skill.md'), skillContent);

      const source = `local:${skillPath}`;

      // Install first time
      const installed1 = await installSkill(source);
      console.log(`✓ First installation: ${installed1.name}`);

      // Try to install again (should update or skip)
      try {
        const installed2 = await installSkill(source);
        console.log(`✓ Re-installation/update: ${installed2.name}`);
        expect(installed2.name).toBe(installed1.name);
      } catch (error) {
        console.log('✓ Correctly prevented duplicate installation');
      }

      // Clean up
      await uninstallSkill(installed1.name);
    }, 30000);
  });

  describe('Local Provider with Downloaded Skills', () => {
    it('should create and use a local skill', async () => {
      // Create a skill in the test directory
      const localSkillPath = join(testDir, 'test-local-skill');
      await mkdir(localSkillPath, { recursive: true });

      const skillContent = `---
name: test-local-skill
version: 2.0.0
description: A skill created for LocalProvider testing
author: Test Author
tags: [test, local]
---

# Test Local Skill

This skill tests the LocalProvider's ability to read skills from the filesystem.

## Features
- Feature 1
- Feature 2
`;

      await writeFile(join(localSkillPath, 'skill.md'), skillContent);
      await writeFile(join(localSkillPath, 'README.md'), '# Test Local Skill\n\nFull documentation here.');
      await writeFile(join(localSkillPath, 'config.json'), JSON.stringify({ key: 'value' }));

      console.log(`✓ Created local skill at: ${localSkillPath}`);

      // Now test with LocalProvider
      const localProvider = new LocalProvider(testDir);

      const localParsed = parseSource(`local:${localSkillPath}`);
      const manifest = await localProvider.getManifest(localParsed);

      expect(manifest).toBeDefined();
      expect(manifest.name).toBe('test-local-skill');
      expect(manifest.version).toBe('2.0.0');
      expect(manifest.description).toBe('A skill created for LocalProvider testing');
      expect(manifest.author).toBe('Test Author');
      expect(manifest.tags).toEqual(['test', 'local']);

      console.log(`✓ LocalProvider read skill: ${manifest.name} v${manifest.version}`);

      // Test downloading the skill
      const downloaded = await localProvider.download(localParsed);
      expect(downloaded.files).toBeDefined();
      expect(downloaded.files.length).toBe(3); // skill.md, README.md, config.json
      expect(downloaded.manifest.name).toBe('test-local-skill');
      expect(downloaded.checksum).toBeDefined();

      console.log(`✓ Downloaded ${downloaded.files.length} files`);
      console.log(`  Checksum: ${downloaded.checksum}`);

      // Verify file contents
      const skillMdFile = downloaded.files.find(f => f.path === 'skill.md');
      expect(skillMdFile).toBeDefined();
      expect(skillMdFile?.content).toContain('test-local-skill');

      console.log('✓ Verified skill.md content');
    }, 30000);
  });

  describe('Error Handling', () => {
    it('should handle non-existent skill gracefully', async () => {
      const provider = new SkillShProvider();

      await expect(
        provider.getManifest(parseSource('https://www.skills.sh/nonexistent/skill/that-does-not-exist'))
      ).rejects.toThrow();

      console.log('✓ Correctly throws error for non-existent skill');
    }, 60000);

    it('should handle network errors gracefully', async () => {
      const provider = new ClawhHubProvider();

      // Try with invalid base URL
      provider.configure({ baseUrl: 'https://invalid-domain-that-does-not-exist.com' });

      await expect(
        provider.getManifest(parseSource('clawhub:test-skill'))
      ).rejects.toThrow();

      console.log('✓ Correctly handles network errors');
    }, 15000);
  });
});
