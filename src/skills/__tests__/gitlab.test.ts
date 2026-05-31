import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GitLabProvider } from '../providers/gitlab.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('GitLabProvider', () => {
  let provider: GitLabProvider;

  beforeEach(() => {
    provider = new GitLabProvider();
    mockFetch.mockReset();
  });

  describe('canHandle', () => {
    it('handles gitlab provider sources', () => {
      expect(provider.canHandle({ provider: 'gitlab', params: {}, raw: 'gitlab:user/repo' })).toBe(true);
    });

    it('rejects non-gitlab sources', () => {
      expect(provider.canHandle({ provider: 'github', params: {}, raw: 'github:user/repo' })).toBe(false);
    });
  });

  describe('list', () => {
    it('fetches skills.json from repository', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({
          skills: [
            { name: 'skill1', version: '1.0.0', description: 'Skill 1' },
            { name: 'skill2', version: '2.0.0', description: 'Skill 2' }
          ]
        })
      });

      const result = await provider.list();

      expect(result).toHaveLength(2);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('gitlab.com'),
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
  });

  describe('getManifest', () => {
    it('fetches skill.md from repository', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: gitlab-skill
version: 1.0.0
description: GitLab skill
---
Content`
      });

      const manifest = await provider.getManifest({
        provider: 'gitlab',
        params: { owner: 'user', repo: 'repo', path: 'skill' },
        raw: 'gitlab:user/repo/skill'
      });

      expect(manifest.name).toBe('gitlab-skill');
      expect(manifest.version).toBe('1.0.0');
    });

    it('throws error when skill not found', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404
      });

      await expect(
        provider.getManifest({
          provider: 'gitlab',
          params: { owner: 'user', repo: 'repo', path: 'nonexistent' },
          raw: 'gitlab:user/repo/nonexistent'
        })
      ).rejects.toThrow();
    });
  });

  describe('download', () => {
    it('downloads skill files', async () => {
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
        status: 200,
        text: async () => JSON.stringify([
          { name: 'skill.md', type: 'blob', path: 'skill/skill.md' },
          { name: 'README.md', type: 'blob', path: 'skill/README.md' }
        ])
      });

      // Mock file downloads (using text instead of blob)
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => 'Skill content'
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => 'README content'
      });

      const result = await provider.download({
        provider: 'gitlab',
        params: { owner: 'user', repo: 'repo', path: 'skill', branch: 'main' },
        raw: 'gitlab:user/repo/skill'
      });

      expect(result.files).toHaveLength(2);
      expect(result.manifest.name).toBe('test-skill');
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
        source: 'gitlab:user/repo/skill',
        version: '1.0.0'
      });

      expect(result).toEqual({
        name: 'test-skill',
        currentVersion: '1.0.0',
        latestVersion: '2.0.0'
      });
    });
  });
});
