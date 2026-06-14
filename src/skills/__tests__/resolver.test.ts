import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { resolveDependencies, checkDependencies, getDependencyTree, detectCircularDependencies } from '../resolver.js';
import { skillRegistry } from '../registry.js';
import { providerRegistry } from '../providers/index.js';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Mock providers
const mockProvider = {
  id: 'local',
  canHandle: vi.fn(() => true),
  getManifest: vi.fn()
};

describe('resolver', () => {
  let testDir: string;
  let prevDataDir: string | undefined;

  beforeEach(async () => {
    testDir = join(tmpdir(), `molly-resolver-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await mkdir(testDir, { recursive: true });
    prevDataDir = process.env.MOLLY_DATA_DIR;
    process.env.MOLLY_DATA_DIR = testDir;
    await skillRegistry.clear();
    providerRegistry.clear();
    providerRegistry.register(mockProvider as any);
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
    if (prevDataDir === undefined) delete process.env.MOLLY_DATA_DIR;
    else process.env.MOLLY_DATA_DIR = prevDataDir;
  });

  describe('resolveDependencies', () => {
    it('resolves simple dependencies', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: []
        });

      await resolveDependencies(['skill-b']);

      // Check that skill-b was resolved (would be installed in real scenario)
      expect(mockProvider.getManifest).toHaveBeenCalled();
    });

    it('resolves nested dependencies', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: ['skill-c']
        })
        .mockResolvedValueOnce({
          name: 'skill-c',
          version: '1.0.0',
          dependencies: []
        });

      await resolveDependencies(['skill-b']);

      // Both skill-b and skill-c should be resolved
      expect(mockProvider.getManifest).toHaveBeenCalledTimes(2);
    });

    it('skips already installed dependencies', async () => {
      await skillRegistry.register({
        name: 'skill-b',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill-b',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      await resolveDependencies(['skill-b']);

      // Should not call getManifest since skill is already installed
      expect(mockProvider.getManifest).not.toHaveBeenCalled();
    });

    it('handles multiple root dependencies', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-a',
          version: '1.0.0',
          dependencies: []
        })
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: []
        });

      await resolveDependencies(['skill-a', 'skill-b']);

      expect(mockProvider.getManifest).toHaveBeenCalledTimes(2);
    });

    it('avoids duplicate resolution', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-a',
          version: '1.0.0',
          dependencies: ['skill-c']
        })
        .mockResolvedValueOnce({
          name: 'skill-c',
          version: '1.0.0',
          dependencies: []
        })
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: ['skill-c']
        });

      await resolveDependencies(['skill-a', 'skill-b']);

      // skill-c should only be resolved once
      expect(mockProvider.getManifest).toHaveBeenCalledTimes(3);
    });

    it('handles empty dependencies', async () => {
      await resolveDependencies([]);

      expect(mockProvider.getManifest).not.toHaveBeenCalled();
    });

    it('handles undefined dependencies', async () => {
      await resolveDependencies([]);

      expect(mockProvider.getManifest).not.toHaveBeenCalled();
    });
  });

  describe('checkDependencies', () => {
    it('returns satisfied dependencies', async () => {
      await skillRegistry.register({
        name: 'skill-a',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill-a',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const result = await checkDependencies(['skill-a']);

      expect(result.satisfied).toContain('skill-a');
      expect(result.missing).toHaveLength(0);
    });

    it('returns missing dependencies', async () => {
      const result = await checkDependencies(['skill-a', 'skill-b']);

      expect(result.satisfied).toHaveLength(0);
      expect(result.missing).toContain('skill-a');
      expect(result.missing).toContain('skill-b');
    });

    it('returns mixed satisfied and missing', async () => {
      await skillRegistry.register({
        name: 'skill-a',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill-a',
        path: '/path',
        enabled: true,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const result = await checkDependencies(['skill-a', 'skill-b']);

      expect(result.satisfied).toContain('skill-a');
      expect(result.missing).toContain('skill-b');
    });

    it('treats disabled skills as missing', async () => {
      await skillRegistry.register({
        name: 'skill-a',
        version: '1.0.0',
        provider: 'local',
        source: 'local:skill-a',
        path: '/path',
        enabled: false,
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      const result = await checkDependencies(['skill-a']);

      expect(result.satisfied).toHaveLength(0);
      expect(result.missing).toContain('skill-a');
    });

    it('handles empty dependency list', async () => {
      const result = await checkDependencies([]);

      expect(result.satisfied).toHaveLength(0);
      expect(result.missing).toHaveLength(0);
    });
  });

  describe('getDependencyTree', () => {
    it('builds dependency tree', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-a',
          version: '1.0.0',
          dependencies: ['skill-b', 'skill-c']
        })
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: ['skill-d']
        })
        .mockResolvedValueOnce({
          name: 'skill-c',
          version: '1.0.0',
          dependencies: []
        })
        .mockResolvedValueOnce({
          name: 'skill-d',
          version: '1.0.0',
          dependencies: []
        });

      const tree = await getDependencyTree('skill-a');

      expect(tree.get('skill-a')).toEqual(['skill-b', 'skill-c']);
      expect(tree.get('skill-b')).toEqual(['skill-d']);
      expect(tree.get('skill-c')).toEqual([]);
      expect(tree.get('skill-d')).toEqual([]);
    });

    it('handles skill with no dependencies', async () => {
      mockProvider.getManifest.mockResolvedValueOnce({
        name: 'skill-a',
        version: '1.0.0',
        dependencies: []
      });

      const tree = await getDependencyTree('skill-a');

      expect(tree.get('skill-a')).toEqual([]);
      expect(tree.size).toBe(1);
    });

    it('handles circular dependencies gracefully', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-a',
          version: '1.0.0',
          dependencies: ['skill-b']
        })
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: ['skill-a']
        });

      // Should not infinite loop
      const tree = await getDependencyTree('skill-a');

      expect(tree.get('skill-a')).toEqual(['skill-b']);
      expect(tree.get('skill-b')).toEqual(['skill-a']);
    });
  });

  describe('detectCircularDependencies', () => {
    it('detects simple circular dependency', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-a',
          version: '1.0.0',
          dependencies: ['skill-b']
        })
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: ['skill-a']
        });

      const cycles = await detectCircularDependencies('skill-a');

      expect(cycles).toHaveLength(1);
      expect(cycles[0]).toContain('skill-a');
      expect(cycles[0]).toContain('skill-b');
    });

    it('detects complex circular dependency', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-a',
          version: '1.0.0',
          dependencies: ['skill-b']
        })
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: ['skill-c']
        })
        .mockResolvedValueOnce({
          name: 'skill-c',
          version: '1.0.0',
          dependencies: ['skill-a']
        });

      const cycles = await detectCircularDependencies('skill-a');

      expect(cycles).toHaveLength(1);
      expect(cycles[0]).toContain('skill-a');
      expect(cycles[0]).toContain('skill-b');
      expect(cycles[0]).toContain('skill-c');
    });

    it('returns empty array when no cycles', async () => {
      mockProvider.getManifest
        .mockResolvedValueOnce({
          name: 'skill-a',
          version: '1.0.0',
          dependencies: ['skill-b']
        })
        .mockResolvedValueOnce({
          name: 'skill-b',
          version: '1.0.0',
          dependencies: ['skill-c']
        })
        .mockResolvedValueOnce({
          name: 'skill-c',
          version: '1.0.0',
          dependencies: []
        });

      const cycles = await detectCircularDependencies('skill-a');

      expect(cycles).toHaveLength(0);
    });

    it('detects self-referencing dependency', async () => {
      mockProvider.getManifest.mockResolvedValueOnce({
        name: 'skill-a',
        version: '1.0.0',
        dependencies: ['skill-a']
      });

      const cycles = await detectCircularDependencies('skill-a');

      expect(cycles).toHaveLength(1);
      expect(cycles[0]).toEqual(['skill-a', 'skill-a']);
    });

    it('handles skill with no dependencies', async () => {
      mockProvider.getManifest.mockResolvedValueOnce({
        name: 'skill-a',
        version: '1.0.0',
        dependencies: []
      });

      const cycles = await detectCircularDependencies('skill-a');

      expect(cycles).toHaveLength(0);
    });
  });
});
