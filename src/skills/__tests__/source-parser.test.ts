import { describe, it, expect } from 'vitest';
import { parseSource, stringifySource, isValidSource } from '../source-parser.js';

describe('parseSource', () => {
  describe('local sources', () => {
    it('parses absolute path', () => {
      const result = parseSource('/path/to/skill');
      expect(result.provider).toBe('local');
      expect(result.params.path).toBe('/path/to/skill');
      expect(result.raw).toBe('/path/to/skill');
    });

    it('parses relative path with ./', () => {
      const result = parseSource('./my-skill');
      expect(result.provider).toBe('local');
      expect(result.params.path).toBe('./my-skill');
    });

    it('parses relative path with ../', () => {
      const result = parseSource('../my-skill');
      expect(result.provider).toBe('local');
      expect(result.params.path).toBe('../my-skill');
    });

    it('parses home directory path', () => {
      const result = parseSource('~/skills/test');
      expect(result.provider).toBe('local');
      expect(result.params.path).toBe('~/skills/test');
    });

    it('parses explicit local prefix', () => {
      const result = parseSource('local:./skill');
      expect(result.provider).toBe('local');
      expect(result.params.path).toBe('./skill');
    });

    it('parses plain name as local', () => {
      const result = parseSource('my-skill');
      expect(result.provider).toBe('local');
      expect(result.params.path).toBe('my-skill');
    });

    it('parses name with dashes and numbers', () => {
      const result = parseSource('my-awesome-skill-123');
      expect(result.provider).toBe('local');
      expect(result.params.path).toBe('my-awesome-skill-123');
    });
  });

  describe('github sources', () => {
    it('parses github URL with tree and branch', () => {
      const result = parseSource('https://github.com/user/repo/tree/main/skill');
      expect(result.provider).toBe('github');
      expect(result.params.owner).toBe('user');
      expect(result.params.repo).toBe('repo');
      expect(result.params.path).toBe('tree/main/skill');
      expect(result.params.branch).toBe('main');
    });

    it('parses github URL with master branch', () => {
      const result = parseSource('https://github.com/user/repo/tree/master/skill');
      expect(result.provider).toBe('github');
      expect(result.params.branch).toBe('master');
    });

    it('parses github URL without path (defaults to main)', () => {
      const result = parseSource('https://github.com/user/repo');
      expect(result.provider).toBe('github');
      expect(result.params.owner).toBe('user');
      expect(result.params.repo).toBe('repo');
      expect(result.params.path).toBe('');
      expect(result.params.branch).toBe('main');
    });

    it('parses explicit github prefix', () => {
      const result = parseSource('github:user/repo/skill');
      expect(result.provider).toBe('github');
      expect(result.params.owner).toBe('user');
      expect(result.params.repo).toBe('repo');
      expect(result.params.path).toBe('skill');
    });

    it('parses github URL with nested path', () => {
      const result = parseSource('https://github.com/user/repo/tree/main/path/to/skill');
      expect(result.provider).toBe('github');
      expect(result.params.path).toBe('tree/main/path/to/skill');
    });
  });

  describe('gitlab sources', () => {
    it('parses gitlab URL with tree', () => {
      const result = parseSource('https://gitlab.com/user/repo/-/tree/main/skill');
      expect(result.provider).toBe('gitlab');
      expect(result.params.owner).toBe('user');
      expect(result.params.repo).toBe('repo');
      expect(result.params.path).toBe('-/tree/main/skill');
      expect(result.params.branch).toBe('main');
    });

    it('parses gitlab URL without path', () => {
      const result = parseSource('https://gitlab.com/user/repo');
      expect(result.provider).toBe('gitlab');
      expect(result.params.owner).toBe('user');
      expect(result.params.repo).toBe('repo');
      expect(result.params.path).toBe('');
      expect(result.params.branch).toBe('main');
    });

    it('parses explicit gitlab prefix', () => {
      const result = parseSource('gitlab:user/repo/skill');
      expect(result.provider).toBe('gitlab');
      expect(result.params.owner).toBe('user');
      expect(result.params.repo).toBe('repo');
      expect(result.params.path).toBe('skill');
    });
  });

  describe('clawhub sources', () => {
    it('parses clawhub URL', () => {
      const result = parseSource('https://clawhub.ai/matrixy/skill-name');
      expect(result.provider).toBe('clawhub');
      expect(result.params.owner).toBe('matrixy');
      expect(result.params.name).toBe('skill-name');
      expect(result.params.version).toBe('latest');
    });

    it('parses clawhub URL with version', () => {
      const result = parseSource('https://clawhub.ai/matrixy/skill-name/v1.0.0');
      expect(result.provider).toBe('clawhub');
      expect(result.params.owner).toBe('matrixy');
      expect(result.params.name).toBe('skill-name');
      expect(result.params.version).toBe('v1.0.0');
    });

    it('parses explicit clawhub prefix', () => {
      const result = parseSource('clawhub:skill-name');
      expect(result.provider).toBe('clawhub');
      expect(result.params.path).toBe('skill-name');
    });
  });

  describe('skillsh sources', () => {
    it('parses skillsh URL', () => {
      const result = parseSource('https://skill.sh/owner/repo/skill-name');
      expect(result.provider).toBe('skillsh');
      expect(result.params.owner).toBe('owner');
      expect(result.params.repo).toBe('repo');
      expect(result.params.name).toBe('skill-name');
      expect(result.params.version).toBe('latest');
    });

    it('parses skillsh URL with version', () => {
      const result = parseSource('https://skill.sh/owner/repo/skill-name/v2.0.0');
      expect(result.provider).toBe('skillsh');
      expect(result.params.owner).toBe('owner');
      expect(result.params.repo).toBe('repo');
      expect(result.params.name).toBe('skill-name');
      expect(result.params.version).toBe('v2.0.0');
    });

    it('parses explicit skillsh prefix', () => {
      const result = parseSource('skillsh:skill-name');
      expect(result.provider).toBe('skillsh');
      expect(result.params.path).toBe('skill-name');
    });
  });

  describe('http sources', () => {
    it('parses zip URL', () => {
      const result = parseSource('https://example.com/skill.zip');
      expect(result.provider).toBe('http');
      expect(result.params.url).toBe('https://example.com/skill.zip');
      expect(result.params.filename).toBe('skill.zip');
    });

    it('parses tar.gz URL', () => {
      const result = parseSource('https://example.com/skill.tar.gz');
      expect(result.provider).toBe('http');
      expect(result.params.url).toBe('https://example.com/skill.tar.gz');
      expect(result.params.filename).toBe('skill.tar.gz');
    });

    it('parses tgz URL', () => {
      const result = parseSource('https://example.com/skill.tgz');
      expect(result.provider).toBe('http');
      expect(result.params.url).toBe('https://example.com/skill.tgz');
      expect(result.params.filename).toBe('skill.tgz');
    });

    it('parses explicit http prefix', () => {
      const result = parseSource('http:https://example.com/skill.zip');
      expect(result.provider).toBe('http');
      expect(result.params.url).toBe('https://example.com/skill.zip');
      expect(result.params.filename).toBe('skill.zip');
    });

    it('parses generic HTTP URL as fallback', () => {
      const result = parseSource('https://example.com/download/skill');
      expect(result.provider).toBe('http');
      expect(result.params.url).toBe('https://example.com/download/skill');
    });
  });
});

describe('stringifySource', () => {
  it('returns the original raw string', () => {
    const parsed = parseSource('github:user/repo/skill');
    expect(stringifySource(parsed)).toBe('github:user/repo/skill');
  });

  it('works with local sources', () => {
    const parsed = parseSource('./my-skill');
    expect(stringifySource(parsed)).toBe('./my-skill');
  });
});

describe('isValidSource', () => {
  it('returns true for valid sources', () => {
    expect(isValidSource('./skill')).toBe(true);
    expect(isValidSource('github:user/repo')).toBe(true);
    expect(isValidSource('https://github.com/user/repo')).toBe(true);
    expect(isValidSource('my-skill')).toBe(true);
  });

  it('returns true for all valid providers', () => {
    expect(isValidSource('local:./skill')).toBe(true);
    expect(isValidSource('github:user/repo')).toBe(true);
    expect(isValidSource('gitlab:user/repo')).toBe(true);
    expect(isValidSource('clawhub:skill')).toBe(true);
    expect(isValidSource('skillsh:skill')).toBe(true);
    expect(isValidSource('http:https://example.com/skill.zip')).toBe(true);
  });
});
