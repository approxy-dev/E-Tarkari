#!/usr/bin/env node
/**
 * Secret scan (Playbook 0.6). gitleaks is the primary tool when installed:
 *
 *   winget install gitleaks          (Windows)
 *   brew install gitleaks            (macOS)
 *
 * This script is the always-available fallback so a leak cannot slip through on
 * a machine without gitleaks. It scans tracked-ish text files for the shapes of
 * real credentials, never for the word "password" in docs.
 *
 * Exit code 1 on any finding, so CI fails.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

/**
 * Runs gitleaks and returns its verdict.
 *
 * The probe and the detection are separate on purpose. `gitleaks detect` exits
 * 1 when it *finds* a leak, which is a result, not an absence of the tool. The
 * first version of this function returned false for any non-zero exit and fell
 * through to the pattern scan, which does not know the entropy rules — so a
 * real gitleaks finding printed "leaks found: 2" and then the script exited 0.
 * The probe answers "is gitleaks here"; the detection's exit code is the
 * verdict.
 */
function runGitleaks() {
  const probe = spawnSync('gitleaks', ['version'], { encoding: 'utf8', shell: isWindows });
  if (probe.status !== 0) return undefined;
  console.log('gitleaks found - running it');
  const result = spawnSync(
    'gitleaks',
    ['detect', '--no-git', '--redact', '--verbose', '--config', '.gitleaks.toml', '--source', '.'],
    { encoding: 'utf8', cwd: root, shell: isWindows, stdio: 'inherit' },
  );
  return result.status === 0;
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.expo',
  '.turbo',
  'dist',
  'dist-web',
  'build',
  'coverage',
  'Initials',
  'reference',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.md',
  '.sql',
  '.sh',
  '.ps1',
  '.env',
  '.example',
  '.txt',
  '.toml',
  '',
]);

/** Shapes that indicate a real credential, not a placeholder. */
const RULES = [
  {
    name: 'AWS access key id',
    pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    name: 'Private key block',
    pattern: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
  },
  {
    name: 'GitHub token',
    pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  },
  {
    name: 'Slack token',
    pattern: /\bxox[abprs]-[0-9A-Za-z-]{10,}/,
  },
  {
    name: 'Google API key',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    name: 'Stripe live secret',
    pattern: /\bsk_live_[0-9A-Za-z]{24,}\b/,
  },
  {
    name: 'JWT that looks real (three long segments)',
    pattern: /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/,
  },
  {
    name: 'eSewa/Khalti-style live key',
    pattern: /\b(?:esewa|khalti)[_-]?(?:live|prod)[_-]?key\s*[=:]\s*['"]?[A-Za-z0-9]{20,}/i,
  },
];

/** Values that are obviously placeholders and must not trip the scanner. */
const PLACEHOLDER =
  /(change[_-]?me|example|placeholder|dummy|dev_only|your[_-]|<[^>]+>|xxx+|TODO|_dev_pw)/i;

function walk(dir, files = []) {
  for (const entry of readdirSyncSafe(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    const stats = statSafe(full);
    if (!stats) continue;
    if (stats.isDirectory()) {
      walk(full, files);
    } else if (TEXT_EXTENSIONS.has(path.extname(entry).toLowerCase()) || entry.startsWith('.env')) {
      if (stats.size < 512 * 1024) files.push(full);
    }
  }
  return files;
}

function readdirSyncSafe(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function statSafe(file) {
  try {
    return statSync(file);
  } catch {
    return null;
  }
}

function main() {
  const gitleaksClean = runGitleaks();
  if (gitleaksClean === true) {
    console.log('OK: gitleaks found no leaks');
    return;
  }
  if (gitleaksClean === false) {
    // A finding is a failure. Falling through to the pattern scan here would
    // report the same tree as clean, because the scan has no entropy rules.
    console.error('FAIL: gitleaks found leaks (see above)');
    process.exitCode = 1;
    return;
  }

  console.log('gitleaks not installed - running the built-in pattern scan');
  const findings = [];

  for (const file of walk(root)) {
    const relative = path.relative(root, file);
    let content;
    try {
      content = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const rule of RULES) {
        if (rule.pattern.test(line) && !PLACEHOLDER.test(line)) {
          findings.push({ file: relative, line: index + 1, rule: rule.name });
        }
      }
    });
  }

  if (findings.length === 0) {
    console.log(`OK: pattern scan, ${RULES.length} rules, 0 findings`);
    return;
  }

  console.error(`\n${findings.length} possible secret(s) found:`);
  for (const finding of findings) {
    console.error(`  ${finding.file}:${finding.line}  [${finding.rule}]`);
  }
  console.error('\nRemove the value, rotate the credential, then re-run.\n');
  process.exit(1);
}

if (!existsSync(path.join(root, 'package.json'))) {
  console.error('Run this from the repository root.');
  process.exit(1);
}

main();
