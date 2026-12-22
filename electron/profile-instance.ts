import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function extractFlagValue(argv: readonly string[], prefix: string): string | undefined {
  for (const arg of argv) {
    if (arg.startsWith(prefix)) {
      const value = arg.slice(prefix.length);
      if (value.trim()) return value;
    }
  }
  return undefined;
}

export function resolveProfileDir(argv: readonly string[], env: NodeJS.ProcessEnv, homeDir: string): string {
  const fromArg = extractFlagValue(argv, '--lauda-profile-dir=');
  const fromEnv = env.LAUDA_PROFILE_DIR?.trim() ? env.LAUDA_PROFILE_DIR : undefined;
  return path.resolve(fromArg || fromEnv || path.join(homeDir, '.lauda'));
}

export function profileKey(profileDir: string, platform: NodeJS.Platform = process.platform): string {
  const resolved = (platform === 'win32' ? path.win32 : path.posix).resolve(profileDir);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function profileHash(profileDir: string, platform: NodeJS.Platform = process.platform): string {
  return createHash('sha256').update(profileKey(profileDir, platform)).digest('hex').slice(0, 24);
}

export function resolveProfileUserDataDir(
  appDataDir: string,
  profileDir: string,
  overrideUserData?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (overrideUserData?.trim()) return path.resolve(overrideUserData.trim());
  return path.join(appDataDir, 'lauda-profiles', profileHash(profileDir, platform));
}

export interface SecondInstanceCheck {
  argv: readonly string[];
  currentProfileDir: string;
  activeScheduleId: string | null | undefined;
  startupFailure: string | null;
  additionalData?: unknown;
  platform?: NodeJS.Platform;
}

export function shouldTriggerScheduleOnSecondInstance(check: SecondInstanceCheck): boolean {
  if (check.startupFailure) return false;
  if (!matchesInstanceProfile(check.argv, check.currentProfileDir, check.additionalData, check.platform)) return false;
  const token = extractFlagValue(check.argv, '--run-scheduled-queue=');
  return Boolean(token && check.activeScheduleId && token === check.activeScheduleId);
}

function matchesInstanceProfile(
  argv: readonly string[],
  currentProfileDir: string | undefined,
  additionalData: unknown,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!currentProfileDir) return true;
  const currentKey = profileKey(currentProfileDir, platform);
  if (additionalData && typeof additionalData === 'object' && 'profileDir' in additionalData) {
    const incoming = (additionalData as { profileDir?: unknown }).profileDir;
    if (typeof incoming === 'string' && profileKey(incoming, platform) !== currentKey) return false;
  }
  const argProfile = extractFlagValue(argv, '--lauda-profile-dir=');
  if (argProfile && profileKey(argProfile, platform) !== currentKey) return false;
  return true;
}

export interface LaunchMediaArgsOptions {
  argv: readonly string[];
  workingDirectory?: string;
  isPackaged: boolean;
  appRoot?: string;
  sourceRoot?: string;
  currentProfileDir?: string;
  additionalData?: unknown;
  platform?: NodeJS.Platform;
}

export function extractLaunchMediaArgs(options: LaunchMediaArgsOptions): string[] {
  const platform = options.platform ?? process.platform;
  if (!matchesInstanceProfile(options.argv, options.currentProfileDir, options.additionalData, platform)) {
    return [];
  }
  if (extractFlagValue(options.argv, '--run-scheduled-queue=')) {
    return [];
  }

  const baseDir = options.workingDirectory?.trim() || process.cwd();
  const appEntries = new Set<string>();
  if (!options.isPackaged) {
    for (const root of [options.appRoot, options.sourceRoot]) {
      if (!root) continue;
      appEntries.add(profileKey(root, platform));
      appEntries.add(profileKey(path.join(root, 'dist', 'electron', 'main.js'), platform));
    }
  }

  const seen = new Set<string>();
  const candidates: string[] = [];
  let skippedUnpackagedEntry = options.isPackaged;

  for (const rawArg of options.argv.slice(1)) {
    const trimmed = rawArg.trim();
    if (!trimmed || trimmed.startsWith('-') || trimmed.includes('\0')) continue;
    let resolved: string;
    if (/^file:\/\//i.test(trimmed)) {
      try { resolved = path.resolve(fileURLToPath(trimmed)); }
      catch { continue; }
    } else {
      resolved = path.resolve(baseDir, trimmed);
    }
    const argKey = profileKey(resolved, platform);
    if (!skippedUnpackagedEntry && (trimmed === '.' || appEntries.has(argKey))) {
      skippedUnpackagedEntry = true;
      continue;
    }
    skippedUnpackagedEntry = true;
    if (!seen.has(argKey)) {
      seen.add(argKey);
      candidates.push(resolved);
    }
  }

  return candidates;
}
