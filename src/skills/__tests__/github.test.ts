import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GitHubProvider } from '../providers/github.js';

// Mock fetch
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('GitHubProvider', () => {
  let provider: GitHubProvider;

  beforeEach(() => {
    provider = new GitHubProvider();
    mockFetch.mockReset();
  });

  describe('canHandle', () => {
    it('handles github provider sources', () => {
      expect(provider.canHandle({ provider: 'github', params: {}, raw: 'github:user/repo' })).toBe(true);
    });

    it('rejects non-github sources', () => {
      expect(provider.canHandle({ provider: 'local', params: {}, raw: './skill' })).toBe(false);
      expect(provider.canHandle({ provider: 'gitlab', params: {}, raw: 'gitlab:user/repo' })).toBe(false);
    });
  });

  describe('list', () => {
    it('fetches skills.json from repository', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({
          skills: [
            { name: 'skill1', version: '1.0.0', description: 'Skill 1', path: 'skill1' },
            { name: 'skill2', version: '2.0.0', description: 'Skill 2', path: 'skill2' }
          ]
        })
      });

      const result = await provider.list();

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('skill1');
      expect(result[1].name).toBe('skill2');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('anthropics/skills'),
        expect.any(Object)
      );
    });

    it('returns empty array when skills.json not found', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      const result = await provider.list();

      expect(result).toEqual([]);
    });

    it('uses default owner/repo when not configured', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ skills: [] })
      });

      await provider.list();

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('anthropics/skills'),
        expect.any(Object)
      );
    });
  });

  describe('getManifest', () => {
    it('fetches skill.md from repository', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: test-skill
version: 1.0.0
description: Test skill
---
Content`
      });

      const manifest = await provider.getManifest({
        provider: 'github',
        params: { owner: 'user', repo: 'repo', path: 'skill-path' },
        raw: 'github:user/repo/skill-path'
      });

      expect(manifest.name).toBe('test-skill');
      expect(manifest.version).toBe('1.0.0');
    });

    it('falls back to manifest.json', async () => {
      // First call for SKILL.md fails
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      // Second call for skill.md fails
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      // Third call for manifest.json succeeds
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({
          name: 'test-skill',
          version: '2.0.0',
          description: 'From JSON'
        })
      });

      const manifest = await provider.getManifest({
        provider: 'github',
        params: { owner: 'user', repo: 'repo', path: 'skill' },
        raw: 'github:user/repo/skill'
      });

      expect(manifest.name).toBe('test-skill');
      expect(manifest.version).toBe('2.0.0');
    });

    it('throws error when skill not found', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404
      });

      await expect(
        provider.getManifest({
          provider: 'github',
          params: { owner: 'user', repo: 'repo', path: 'nonexistent' },
          raw: 'github:user/repo/nonexistent'
        })
      ).rejects.toThrow();
    });
  });

  describe('download', () => {
    it('downloads skill files from repository', async () => {
      // Mock getManifest
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: test-skill
version: 1.0.0
---
Content`
      });

      // Mock directory listing
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { name: 'skill.md', type: 'file', path: 'skill/skill.md', download_url: 'https://raw.githubusercontent.com/user/repo/main/skill/skill.md' },
          { name: 'README.md', type: 'file', path: 'skill/README.md', download_url: 'https://raw.githubusercontent.com/user/repo/main/skill/README.md' }
        ]
      });

      // Mock file downloads
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => 'Skill content'
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => 'README content'
      });

      const result = await provider.download({
        provider: 'github',
        params: { owner: 'user', repo: 'repo', path: 'skill', branch: 'main' },
        raw: 'github:user/repo/skill'
      });

      expect(result.files).toHaveLength(2);
      expect(result.manifest.name).toBe('test-skill');
      expect(result.checksum).toBeDefined();
    });
  });

  describe('search', () => {
    it('searches skills from skills.json', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({
          skills: [
            { name: 'react-ui', version: '1.0.0', description: 'React components', tags: ['frontend'] },
            { name: 'node-api', version: '1.0.0', description: 'Node utilities', tags: ['backend'] }
          ]
        })
      });

      const result = await provider.search({ query: 'react' });

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('react-ui');
    });
  });

  describe('checkUpdate', () => {
    it('checks for newer version', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: test-skill
version: 2.0.0
---
Content`
      });

      const result = await provider.checkUpdate({
        source: 'github:user/repo/skill',
        version: '1.0.0'
      });

      expect(result).toEqual({
        name: 'test-skill',
        currentVersion: '1.0.0',
        latestVersion: '2.0.0'
      });
    });

    it('returns null when up to date', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: test-skill
version: 1.0.0
---
Content`
      });

      const result = await provider.checkUpdate({
        source: 'github:user/repo/skill',
        version: '1.0.0'
      });

      expect(result).toBeNull();
    });
  });
});
