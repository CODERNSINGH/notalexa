#!/usr/bin/env node
/**
 * Packages notalexa and signs it with a STABLE identity when one exists.
 *
 * Why this matters: macOS privacy permissions (Input Monitoring, Microphone) are
 * attached to the app's code-signing identity.
 *   - Ad-hoc signature ("-")   → identity = hash of the exact binary. Every rebuild
 *                                 is a "new app", so the old permission toggle stops
 *                                 working (it stays ON in System Settings but no longer
 *                                 matches the app).
 *   - Certificate signature    → identity = bundle id + certificate. Permissions
 *                                 survive every rebuild.
 *
 * Order of preference: CSC_NAME env → "Developer ID Application" → "Apple Development"
 * (free with any Apple ID in Xcode) → ad-hoc.
 */
import { execFileSync, spawnSync } from 'node:child_process';

function findIdentity() {
  if (process.env.CSC_NAME) return process.env.CSC_NAME;
  let out = '';
  try {
    out = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  } catch {
    return null;
  }
  const ids = [...out.matchAll(/\)\s+([0-9A-F]{40})\s+"([^"]+)"/g)].map((m) => ({ hash: m[1], name: m[2] }));
  const pick = ids.find((i) => i.name.startsWith('Developer ID Application')) ?? ids.find((i) => i.name.startsWith('Apple Development'));
  return pick ? pick.hash : null;
}

const identity = findIdentity();
console.log(identity ? `[package] signing with certificate ${identity.slice(0, 8)}… (permissions survive rebuilds)` : '[package] no certificate found → ad-hoc signature (re-grant Input Monitoring after each rebuild)');

const args = ['electron-builder', '--mac', '--arm64', `-c.mac.identity=${identity ?? '-'}`];
const res = spawnSync('npx', args, { stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
process.exit(res.status ?? 1);
