import { describe, it, expect, beforeEach, vi } from 'vitest';
import { HttpProvider } from '../providers/http.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('HttpProvider', () => {
  let provider: HttpProvider;

  beforeEach(() => {
    provider = new HttpProvider();
    mockFetch.mockReset();
  });

  describe('canHandle', () => {
    it('handles http provider sources', () => {
      expect(provider.canHandle({ provider: 'http', params: {}, raw: 'http://example.com/skill.zip' })).toBe(true);
    });

    it('rejects non-http sources', () => {
      expect(provider.canHandle({ provider: 'github', params: {}, raw: 'github:user/repo' })).toBe(false);
    });
  });

  describe('getManifest', () => {
    it('fetches skill.md from same directory', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: async () => `---
name: http-skill
version: 1.0.0
description: HTTP skill
---
Content`
      });

      const manifest = await provider.getManifest({
        provider: 'http',
        params: { url: 'https://example.com/skills/skill.zip' },
        raw: 'https://example.com/skills/skill.zip'
      });

      expect(manifest.name).toBe('http-skill');
      expect(manifest.version).toBe('1.0.0');
      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/skills/skill.md',
        expect.any(Object)
      );
    });

    it('returns minimal manifest when skill.md not found', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      const manifest = await provider.getManifest({
        provider: 'http',
        params: { url: 'https://example.com/skills/skill.zip' },
        raw: 'https://example.com/skills/skill.zip'
      });

      expect(manifest.name).toBe('skill');
      expect(manifest.version).toBe('1.0.0');
    });

    it('extracts name from URL', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      const manifest = await provider.getManifest({
        provider: 'http',
        params: { url: 'https://example.com/my-awesome-skill.tar.gz' },
        raw: 'https://example.com/my-awesome-skill.tar.gz'
      });

      expect(manifest.name).toBe('my-awesome-skill');
    });
  });

  describe('download', () => {
    it('downloads and extracts zip file', async () => {
      // Mock download (called first in download method)
      const mockJson = {
        files: [
          { path: 'skill.md', content: 'Skill content' },
          { path: 'README.md', content: 'README content' }
        ]
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(mockJson)).buffer
      });

      // Mock getManifest (called second in download method)
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => `---
name: test-skill
version: 1.0.0
---
Content`
      });

      const result = await provider.download({
        provider: 'http',
        params: { url: 'https://example.com/skill.zip' },
        raw: 'https://example.com/skill.zip'
      });

      expect(result.files).toHaveLength(2);
      expect(result.manifest.name).toBe('test-skill');
      expect(result.checksum).toBeDefined();
    });

    it('handles non-JSON response as single file', async () => {
      // Mock download with binary data (called first)
      const mockBuffer = new ArrayBuffer(100);
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => mockBuffer
      });

      // Mock getManifest (skill.md not found, called second)
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      const result = await provider.download({
        provider: 'http',
        params: { url: 'https://example.com/skill.zip' },
        raw: 'https://example.com/skill.zip'
      });

      expect(result.files).toHaveLength(1);
      expect(result.files[0].path).toBe('skill');
    });

    it('throws error on download failure', async () => {
      // Mock getManifest (skill.md not found)
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      // Mock download failure
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404
      });

      await expect(
        provider.download({
          provider: 'http',
          params: { url: 'https://example.com/nonexistent.zip' },
          raw: 'https://example.com/nonexistent.zip'
        })
      ).rejects.toThrow();
    });
  });
});
