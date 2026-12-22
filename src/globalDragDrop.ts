export function isExternalFileDrag(
  dataTransfer: Pick<DataTransfer, 'types'> | null | undefined,
): boolean {
  if (!dataTransfer?.types) return false;
  const types = Array.from(dataTransfer.types);
  if (types.includes('application/x-lauda-queue')) return false;
  return types.includes('Files');
}

export function extractDroppedFilePaths(
  dataTransfer: Pick<DataTransfer, 'files'> | null | undefined,
  resolvePath: (file: File) => string,
): string[] {
  const files = Array.from(dataTransfer?.files ?? []);
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const file of files) {
    let resolved = '';
    try {
      resolved = resolvePath(file) || '';
    } catch {
      resolved = '';
    }
    const clean = resolved.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    paths.push(clean);
  }
  return paths;
}

export function mergeIncomingMediaPaths(existing: readonly string[], incoming: readonly string[]): string[] {
  return [...new Set([...existing, ...incoming])];
}

function normalizePathKey(filePath: string, caseInsensitive: boolean): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

export function countIgnoredDroppedEntries(
  droppedPaths: readonly string[],
  resolvedMediaPaths: readonly string[],
  caseInsensitive = typeof process !== 'undefined'
    ? process.platform === 'win32'
    : typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent),
): number {
  const resolvedKeys = resolvedMediaPaths.map(item => normalizePathKey(item, caseInsensitive));
  let ignored = 0;
  for (const rawPath of droppedPaths) {
    const key = normalizePathKey(rawPath, caseInsensitive);
    if (!key) continue;
    const prefix = `${key}/`;
    const matched = resolvedKeys.some(found => found === key || found.startsWith(prefix));
    if (!matched) ignored += 1;
  }
  return ignored;
}

export function hasOpenModalDialog(doc: Pick<Document, 'querySelector'> | null | undefined): boolean {
  return Boolean(doc?.querySelector?.('dialog[open]'));
}
