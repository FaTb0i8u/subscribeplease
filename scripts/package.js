#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');

const EXTENSION_FILES = [
  'rules.json',
  'background.js',
  'player.js',
  'player.css',
  'popup.html',
  'popup.css',
  'popup.js',
  'shared/settings.js',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png',
];

function buildManifestForTarget(baseManifest, target) {
  const manifest = JSON.parse(JSON.stringify(baseManifest));

  if (target === 'firefox') {
    manifest.background = {
      scripts: ['shared/settings.js', 'background.js'],
    };
    manifest.browser_specific_settings = {
      gecko: {
        id: 'subscribeplease@fatb0i8u.github.io',
        strict_min_version: '115.0',
      },
    };
  }

  return manifest;
}

function collectManifestAssets(manifest) {
  const assets = new Set();

  if (manifest.background?.service_worker) {
    assets.add(manifest.background.service_worker);
  }
  for (const script of manifest.background?.scripts || []) {
    assets.add(script);
  }
  if (manifest.action?.default_popup) {
    assets.add(manifest.action.default_popup);
  }
  for (const iconPath of Object.values(manifest.action?.default_icon || {})) {
    assets.add(iconPath);
  }
  for (const iconPath of Object.values(manifest.icons || {})) {
    assets.add(iconPath);
  }
  for (const resource of manifest.declarative_net_request?.rule_resources || []) {
    if (resource.path) assets.add(resource.path);
  }
  for (const cs of manifest.content_scripts || []) {
    for (const file of [...(cs.css || []), ...(cs.js || [])]) {
      assets.add(file);
    }
  }

  return [...assets];
}

function createZipArchive(sourceDir, zipPath) {
  if (fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
  }

  try {
    execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: sourceDir });
    return;
  } catch {
    // Fall back to Python's standard library zipfile module
  }

  const pyScript = [
    'import os, sys, zipfile',
    'src, out = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:',
    '    for root, _, files in os.walk(src):',
    '        for name in sorted(files):',
    '            full = os.path.join(root, name)',
    '            rel = os.path.relpath(full, src)',
    '            zf.write(full, rel)',
  ].join('\n');

  execFileSync('python3', ['-c', pyScript, sourceDir, zipPath]);
}

function packageTarget(target, options = {}) {
  const rootDir = options.rootDir || ROOT;
  const distDir = options.distDir || DIST_DIR;
  const baseManifest = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8')
  );
  const manifest = buildManifestForTarget(baseManifest, target);

  const stageDir = path.join(distDir, target);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  for (const relPath of EXTENSION_FILES) {
    const srcPath = path.join(rootDir, relPath);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing required extension file: ${relPath}`);
    }
    const destPath = path.join(stageDir, relPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
  }

  fs.writeFileSync(
    path.join(stageDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  );

  for (const asset of collectManifestAssets(manifest)) {
    const stagedAsset = path.join(stageDir, asset);
    if (!fs.existsSync(stagedAsset)) {
      throw new Error(`Manifest references missing staged asset: ${asset}`);
    }
  }

  const zipName = `subscribeplease-${target}-v${manifest.version}.zip`;
  const zipPath = path.join(distDir, zipName);
  createZipArchive(stageDir, zipPath);

  return { target, version: manifest.version, stageDir, zipPath, manifest };
}

function parseTargets(argv) {
  const flag = argv.find((arg) => arg.startsWith('--target='));
  const value = flag ? flag.slice('--target='.length) : 'all';
  if (value === 'all') return ['chrome', 'firefox'];
  if (value === 'chrome' || value === 'firefox') return [value];
  throw new Error(`Unknown target "${value}". Use chrome, firefox, or all.`);
}

if (require.main === module) {
  const targets = parseTargets(process.argv.slice(2));
  for (const target of targets) {
    const result = packageTarget(target);
    console.log(`Built ${target} v${result.version}: ${path.relative(ROOT, result.zipPath)}`);
  }
}

module.exports = {
  EXTENSION_FILES,
  buildManifestForTarget,
  collectManifestAssets,
  packageTarget,
};
