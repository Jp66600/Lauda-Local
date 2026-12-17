import { createHash } from 'node:crypto';
import path from 'node:path';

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
  const resolved = path.resolve(profileDir);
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
  const platform = check.platform ?? process.platform;
  const currentKey = profileKey(check.currentProfileDir, platform);
  if (check.additionalData && typeof check.additionalData === 'object' && 'profileDir' in check.additionalData) {
    const incoming = (check.additionalData as { profileDir?: unknown }).profileDir;
    if (typeof incoming === 'string' && profileKey(incoming, platform) !== currentKey) return false;
  }
  const argProfile = extractFlagValue(check.argv, '--lauda-profile-dir=');
  if (argProfile && profileKey(argProfile, platform) !== currentKey) return false;
  const token = extractFlagValue(check.argv, '--run-scheduled-queue=');
  return Boolean(token && check.activeScheduleId && token === check.activeScheduleId);
}
