import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SkillShProvider } from '../providers/skillsh.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('SkillShProvider', () => {
  let provider: SkillShProvider;

  beforeEach(() => {
    provider = new SkillShProvider();
    mockFetch.mockReset();
  });

  describe('canHandle', () => {
    it('handles skillsh provider sources', () => {
      expect(provider.canHandle({ provider: 'skillsh', params: {}, raw: 'skillsh:skill' })).toBe(true);
    });

    it('rejects non-skillsh sources', () => {
      expect(provider.canHandle({ provider: 'clawhub', params: {}, raw: 'clawhub:skill' })).toBe(false);
    });
  });

  describe('list', () => {
    it('fetches skills from API', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({
          skills: [
            { name: 'skill1', version: '1.0.0', description: 'Skill 1', author: 'Author 1' },
            { name: 'skill2', version: '2.0.0', description: 'Skill 2', author: 'Author 2' }
          ]
        })
      });

      const result = await provider.list();

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('skill1');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('api.github.com'),
        expect.any(Object)
      );
    });

    it('applies pagination', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ skills: [] })
      });

      await provider.list({ limit: 5, offset: 10 });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('api.github.com'),
        expect.any(Object)
      );
    });

    it('returns empty array on API failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500
      });

      const result = await provider.list();
      expect(result).toEqual([]);
    });
  });

  describe('search', () => {
    it('searches skills by query', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({
          skills: [
            { name: 'node-skill', version: '1.0.0', description: 'Node skill', author: 'Author', tags: ['node'] }
          ]
        })
      });

      const result = await provider.search({ query: 'node' });

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('node-skill');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('api.github.com'),
        expect.any(Object)
      );
    });
  });

  describe('getManifest', () => {
    it('fetches manifest from API', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: test-skill
version: 1.0.0
description: Test skill
author: Author
tags: [test]
---

# Test Skill

This is a test skill.
`
      });

      const manifest = await provider.getManifest({
        provider: 'skillsh',
        params: { owner: 'test-owner', repo: 'test-repo', name: 'test-skill' },
        raw: 'skillsh:test-owner/test-repo/test-skill'
      });

      expect(manifest.name).toBe('test-skill');
      expect(manifest.version).toBe('1.0.0');
    });

    it('throws error when skill not found', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      await expect(
        provider.getManifest({
          provider: 'skillsh',
          params: { owner: 'test-owner', repo: 'test-repo', name: 'nonexistent' },
          raw: 'skillsh:test-owner/test-repo/nonexistent'
        })
      ).rejects.toThrow();
    });
  });

  describe('download', () => {
    it('downloads skill files', async () => {
      // Mock GitHub API response for listing files
      mockFetch.mockResolvedValueOnce({
        ok: true,
        headers: {
          get: (key: string) => key === 'content-type' ? 'application/json' : null
        },
        json: async () => [
          {
            type: 'file',
            path: 'skills/test-skill/skill.md',
            download_url: 'https://raw.githubusercontent.com/test-owner/test-repo/main/skills/test-skill/skill.md'
          },
          {
            type: 'file',
            path: 'skills/test-skill/README.md',
            download_url: 'https://raw.githubusercontent.com/test-owner/test-repo/main/skills/test-skill/README.md'
          }
        ]
      });

      // Mock file downloads (getManifest will be called first, then actual file downloads)
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => '# Test Skill\n\nSkill content'
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => '# Test Skill\n\nSkill content'
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => '# README\n\nREADME content'
      });

      const result = await provider.download({
        provider: 'skillsh',
        params: { owner: 'test-owner', repo: 'test-repo', name: 'test-skill' },
        raw: 'skillsh:test-owner/test-repo/test-skill'
      });

      expect(result.files).toHaveLength(2);
      expect(result.manifest.name).toBe('test-skill');
      expect(result.checksum).toBeDefined();
    });
  });

  describe('checkUpdate', () => {
    it('checks for newer version', async () => {
      // Mock getManifest (fetches skill.md as text)
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: test-skill
version: 2.0.0
description: Test
---

# Test Skill
`
      });

      const result = await provider.checkUpdate({
        source: 'skillsh:test-owner/test-repo/test-skill',
        version: '1.0.0'
      });

      expect(result).toEqual({
        name: 'test-owner/test-repo/test-skill',
        currentVersion: '1.0.0',
        latestVersion: '2.0.0'
      });
    });

    it('returns null when up to date', async () => {
      // Mock getManifest (fetches skill.md as text)
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: test-skill
version: 1.0.0
description: Test
---

# Test Skill
`
      });

      const result = await provider.checkUpdate({
        source: 'skillsh:test-owner/test-repo/test-skill',
        version: '1.0.0'
      });

      expect(result).toBeNull();
    });
  });
});
