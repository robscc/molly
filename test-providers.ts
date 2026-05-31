#!/usr/bin/env tsx
import { parseSource } from './src/skills/source-parser.js';
import { providerRegistry } from './src/skills/providers/index.js';
import { initializeProviders } from './src/skills/providers/index.js';
import { LocalProvider } from './src/skills/providers/local.js';
import { GitHubProvider } from './src/skills/providers/github.js';
import { GitLabProvider } from './src/skills/providers/gitlab.js';
import { SkillShProvider } from './src/skills/providers/skillsh.js';
import { ClawhHubProvider } from './src/skills/providers/clawhub.js';
import { HttpProvider } from './src/skills/providers/http.js';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

async function testProvider(name: string, source: string, provider: any) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Testing: ${name}`);
  console.log(`Source: ${source}`);
  console.log('='.repeat(60));

  try {
    const parsed = parseSource(source);
    console.log(`✅ Parse: ${JSON.stringify(parsed, null, 2)}`);

    console.log(`\n📋 Getting manifest...`);
    const manifest = await provider.getManifest(parsed);
    console.log(`✅ Manifest: ${JSON.stringify(manifest, null, 2)}`);

    console.log(`\n📦 Downloading...`);
    const downloaded = await provider.download(parsed);
    console.log(`✅ Downloaded ${downloaded.files.length} files:`);
    downloaded.files.forEach(f => console.log(`   - ${f.path}`));
    console.log(`   Checksum: ${downloaded.checksum}`);

    return { name, source, success: true, files: downloaded.files.length };
  } catch (error: any) {
    console.log(`❌ Failed: ${error.message}`);
    return { name, source, success: false, error: error.message };
  }
}

async function main() {
  console.log('🧪 Molly Skill Provider Test Suite\n');

  await initializeProviders();

  const results = [];

  // 1. Local
  const localTestDir = '/tmp/molly-test-skill-local';
  await mkdir(localTestDir, { recursive: true });
  await writeFile(join(localTestDir, 'skill.md'), `---
name: test-local-skill
version: 1.0.0
description: A test skill for local provider testing
author: Test Author
---

# Test Local Skill

This is a test skill for local provider.
`);

  results.push(await testProvider(
    'Local',
    `local:${localTestDir}`,
    new LocalProvider()
  ));

  // 2. GitHub - vercel-labs/skills has find-skills
  results.push(await testProvider(
    'GitHub',
    'github:vercel-labs/skills/skills/find-skills',
    new GitHubProvider()
  ));

  // 3. GitLab - Try to find a real GitLab repo with skills
  // Most likely won't work as there aren't many public Claude skills on GitLab
  results.push(await testProvider(
    'GitLab',
    'gitlab:gitlab-org/gitlab/docs/.claude/skills',
    new GitLabProvider()
  ));

  // 4. SkillSh - This is essentially GitHub-backed
  results.push(await testProvider(
    'SkillSh',
    'skillsh:vercel-labs/skills/find-skills',
    new SkillShProvider()
  ));

  // 5. ClawhHub - The API might not exist or be public
  results.push(await testProvider(
    'ClawhHub',
    'clawhub:matrixy/agent-browser-clawdbot',
    new ClawhHubProvider()
  ));

  // 6. HTTP - Try downloading from GitHub releases
  results.push(await testProvider(
    'HTTP',
    'http:https://github.com/anthropics/claude-code/archive/refs/heads/main.zip',
    new HttpProvider()
  ));

  // Cleanup
  await rm(localTestDir, { recursive: true, force: true });

  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('📊 TEST SUMMARY');
  console.log('='.repeat(60));

  results.forEach(r => {
    const status = r.success ? '✅ PASS' : '❌ FAIL';
    console.log(`${status} ${r.name}: ${r.source}`);
    if (!r.success) {
      console.log(`      Error: ${r.error}`);
    } else {
      console.log(`      Files: ${r.files}`);
    }
  });

  console.log('\n' + '='.repeat(60));
  const passed = results.filter(r => r.success).length;
  console.log(`Total: ${passed}/${results.length} passed`);
}

main().catch(console.error);
