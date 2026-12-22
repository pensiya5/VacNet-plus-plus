import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageReleaseTargets } from './release-lib.mjs';

function parseArgs(argv) {
  let targetArg = 'all';
  let verifyOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--verify-only') {
      verifyOnly = true;
      continue;
    }
    if (arg === '--target') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --target. Expected chrome, firefox, or all.');
      }
      targetArg = next;
      continue;
    }
    if (arg.startsWith('--target=')) {
      targetArg = arg.slice('--target='.length);
      continue;
    }
    throw new Error(`Unknown argument "${arg}". Supported flags: --target <chrome|firefox|all>, --verify-only`);
  }

  let targets;
  if (targetArg === 'all') {
    targets = ['chrome', 'firefox'];
  } else if (targetArg === 'chrome' || targetArg === 'firefox') {
    targets = [targetArg];
  } else {
    throw new Error(`Invalid target "${targetArg}". Expected chrome, firefox, or all.`);
  }

  return { targets, verifyOnly };
}

async function main() {
  const { targets, verifyOnly } = parseArgs(process.argv.slice(2));
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const result = await packageReleaseTargets({ rootDir, targets, verifyOnly });

  for (const verification of result.verifications) {
    console.log(`Verified ${verification.target} build (${verification.files.length} files): ${verification.buildDir}`);
  }

  if (verifyOnly) return;

  for (const archive of result.archives) {
    console.log(`Packaged ${archive.filename} (${archive.bytes} bytes, ${archive.fileCount} files) sha256=${archive.sha256}`);
  }
  if (result.checksumsPath) {
    console.log(`Wrote checksums: ${result.checksumsPath}`);
  }
  console.log(`GitHub release notes: ${path.join(result.outDir, `release-${result.version}.md`)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
