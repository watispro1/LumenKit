/**
 * Parsed semantic version tuple (`major.minor.patch`).
 */
export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

const SEMVER_REGEX = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Parses a semantic version string (e.g. `'1.4.2'`, `'v2.0.0-beta.1'`).
 * Returns `null` if the string is not valid semver.
 */
export function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER_REGEX.exec(version.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    return null;
  }
  return { major, minor, patch };
}

/**
 * Compares two parsed semantic versions.
 * Returns `-1` if `a < b`, `0` if `a === b`, or `1` if `a > b`.
 */
export function compareSemver(a: ParsedSemver, b: ParsedSemver): -1 | 0 | 1 {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}

/**
 * Evaluates whether `version` satisfies a semver range expression.
 * Supports `*`, exact (`1.2.3`), caret (`^1.2.3`), tilde (`~1.2.3`),
 * and comparators (`>=`, `>`, `<=`, `<`, `=`).
 */
export function satisfiesSemver(version: string, range: string): boolean {
  const trimmed = range.trim();
  if (trimmed === '*' || trimmed === '' || trimmed === 'latest') {
    return true;
  }

  const actual = parseSemver(version);
  if (!actual) return false;

  if (trimmed.startsWith('^')) {
    const base = parseSemver(trimmed.slice(1));
    if (!base) return false;
    if (compareSemver(actual, base) < 0) return false;
    if (base.major > 0) return actual.major === base.major;
    if (base.minor > 0) return actual.major === 0 && actual.minor === base.minor;
    return actual.major === 0 && actual.minor === 0 && actual.patch === base.patch;
  }

  if (trimmed.startsWith('~')) {
    const base = parseSemver(trimmed.slice(1));
    if (!base) return false;
    if (compareSemver(actual, base) < 0) return false;
    return actual.major === base.major && actual.minor === base.minor;
  }

  const compMatch = /^(>=|<=|>|<|=)\s*(.+)$/.exec(trimmed);
  if (compMatch) {
    const op = compMatch[1];
    const target = parseSemver(compMatch[2] ?? '');
    if (!target) return false;
    const cmp = compareSemver(actual, target);
    switch (op) {
      case '>=':
        return cmp >= 0;
      case '<=':
        return cmp <= 0;
      case '>':
        return cmp > 0;
      case '<':
        return cmp < 0;
      case '=':
        return cmp === 0;
    }
  }

  const exact = parseSemver(trimmed);
  if (!exact) return false;
  return compareSemver(actual, exact) === 0;
}
