// Metro must watch the monorepo root so edits in packages/shared hot-reload.
// Without this, Expo + pnpm workspaces is the classic "changes never appear" bug
// (Playbook 0.2 pitfall).
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [monorepoRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];
// Resolve the workspace package from source, so no build step is needed in dev.
config.resolver.disableHierarchicalLookup = false;

module.exports = config;
