import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ClawhHubProvider } from '../providers/clawhub.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('ClawhHubProvider', () => {
  let provider: ClawhHubProvider;

  beforeEach(() => {
    provider = new ClawhHubProvider();
    mockFetch.mockReset();
  });

  describe('canHandle', () => {
    it('handles clawhub provider sources', () => {
      expect(provider.canHandle({ provider: 'clawhub', params: {}, raw: 'clawhub:skill' })).toBe(true);
    });

    it('rejects non-clawhub sources', () => {
      expect(provider.canHandle({ provider: 'github', params: {}, raw: 'github:user/repo' })).toBe(false);
    });
  });

  describe('list', () => {
    it('fetches skills from API', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skills: [
            { name: 'skill1', version: '1.0.0', description: 'Skill 1', author: 'Author 1', downloads: 100, rating: 4.5 },
            { name: 'skill2', version: '2.0.0', description: 'Skill 2', author: 'Author 2', downloads: 200, rating: 4.8 }
          ]
        })
      });

      const result = await provider.list();

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('skill1');
      expect(result[0].downloads).toBe(100);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('clawhub.ai'),
        expect.any(Object)
      );
    });

    it('applies pagination', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skills: [
            { name: 'skill1', version: '1.0.0', description: 'Skill 1', author: 'Author 1' }
          ]
        })
      });

      await provider.list({ limit: 10, offset: 20 });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('limit=10'),
        expect.any(Object)
      );
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('offset=20'),
        expect.any(Object)
      );
    });

    it('throws error on API failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500
      });

      await expect(provider.list()).rejects.toThrow();
    });
  });

  describe('search', () => {
    it('searches skills by query', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          results: [
            { name: 'react-skill', version: '1.0.0', description: 'React skill', author: 'Author' }
          ]
        })
      });

      const result = await provider.search({ query: 'react' });

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('react-skill');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('q=react'),
        expect.any(Object)
      );
    });
  });

  describe('getManifest', () => {
    it('fetches manifest from API', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          name: 'test-skill',
          version: '1.0.0',
          description: 'Test skill',
          author: 'Author',
          tags: ['test'],
          dependencies: ['dep1']
        })
      });

      const manifest = await provider.getManifest({
        provider: 'clawhub',
        params: { owner: 'test-owner', name: 'test-skill' },
        raw: 'clawhub:test-owner/test-skill'
      });

      expect(manifest.name).toBe('test-skill');
      expect(manifest.version).toBe('1.0.0');
      expect(manifest.dependencies).toEqual(['dep1']);
    });

    it('throws error when skill not found', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      await expect(
        provider.getManifest({
          provider: 'clawhub',
          params: { owner: 'test-owner', name: 'nonexistent' },
          raw: 'clawhub:test-owner/nonexistent'
        })
      ).rejects.toThrow();
    });
  });

  describe('download', () => {
    it('downloads skill tarball', async () => {
      // Mock download - return a mock tarball as JSON (simplified)
      const mockFiles = {
        files: [
          { path: 'skill.md', content: 'Skill content' },
          { path: 'README.md', content: 'README content' }
        ]
      };
      const mockBuffer = Buffer.from(JSON.stringify(mockFiles));
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => mockBuffer.buffer.slice(mockBuffer.byteOffset, mockBuffer.byteOffset + mockBuffer.byteLength)
      });

      // Mock getManifest
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          name: 'test-skill',
          version: '1.0.0',
          description: 'Test'
        })
      });

      const result = await provider.download({
        provider: 'clawhub',
        params: { owner: 'test-owner', name: 'test-skill' },
        raw: 'clawhub:test-owner/test-skill'
      });

      expect(result.manifest.name).toBe('test-skill');
      expect(result.checksum).toBeDefined();
    });
  });

  describe('checkUpdate', () => {
    it('checks for newer version', async () => {
      // Mock versions endpoint
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { version: '2.0.0', changelog: 'New features' },
          { version: '1.0.0', changelog: 'Initial release' }
        ]
      });

      const result = await provider.checkUpdate({
        source: 'clawhub:test-owner/test-skill',
        version: '1.0.0'
      });

      expect(result).toEqual({
        name: 'test-owner/test-skill',
        currentVersion: '1.0.0',
        latestVersion: '2.0.0',
        changelog: 'New features'
      });
    });

    it('returns null when up to date', async () => {
      // Mock versions endpoint
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { version: '1.0.0', changelog: 'Initial release' }
        ]
      });

      const result = await provider.checkUpdate({
        source: 'clawhub:test-owner/test-skill',
        version: '1.0.0'
      });

      expect(result).toBeNull();
    });
  });
});
