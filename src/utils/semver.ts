/**
 * Parsed semantic version tuple (`major.minor.patch` with optional prerelease flag).
 */
export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: string | null;
}

const SEMVER_REGEX = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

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
  return { major, minor, patch, prerelease: match[4] ?? null };
}

/**
 * Compares two parsed semantic versions according to SemVer 2.0.0 precedence.
 * Returns `-1` if `a < b`, `0` if `a === b`, or `1` if `a > b`.
 */
export function compareSemver(a: ParsedSemver, b: ParsedSemver): -1 | 0 | 1 {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  // Prerelease has lower precedence than the normal version
  if (a.prerelease && !b.prerelease) return -1;
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && b.prerelease) {
    if (a.prerelease === b.prerelease) return 0;
    return a.prerelease < b.prerelease ? -1 : 1;
  }
  return 0;
}

function matchesSingleComparator(actual: ParsedSemver, token: string): boolean {
  if (token === '*' || token === 'x' || token === 'X' || token === 'latest') {
    return actual.prerelease === null;
  }

  // X-ranges: 1.x, 1.X, 1.*, 1.2.x, 1.2.*
  const xRangeMajor = /^(\d+)\.[xX*](?:\.[xX*])?$/.exec(token);
  if (xRangeMajor) {
    if (actual.prerelease !== null) return false;
    return actual.major === Number(xRangeMajor[1]);
  }
  const xRangeMinor = /^(\d+)\.(\d+)\.[xX*]$/.exec(token);
  if (xRangeMinor) {
    if (actual.prerelease !== null) return false;
    return actual.major === Number(xRangeMinor[1]) && actual.minor === Number(xRangeMinor[2]);
  }

  if (token.startsWith('^')) {
    const base = parseSemver(token.slice(1));
    if (!base) {
      throw new Error(`LumenKit: invalid semver range "${token}".`);
    }
    if (actual.prerelease !== null) {
      if (
        base.prerelease === null ||
        actual.major !== base.major ||
        actual.minor !== base.minor ||
        actual.patch !== base.patch
      ) {
        return false;
      }
    }
    if (compareSemver(actual, base) < 0) return false;
    if (base.major > 0) return actual.major === base.major;
    if (base.minor > 0) return actual.major === 0 && actual.minor === base.minor;
    return actual.major === 0 && actual.minor === 0 && actual.patch === base.patch;
  }

  if (token.startsWith('~')) {
    const base = parseSemver(token.slice(1));
    if (!base) {
      throw new Error(`LumenKit: invalid semver range "${token}".`);
    }
    if (actual.prerelease !== null) {
      if (
        base.prerelease === null ||
        actual.major !== base.major ||
        actual.minor !== base.minor ||
        actual.patch !== base.patch
      ) {
        return false;
      }
    }
    if (compareSemver(actual, base) < 0) return false;
    return actual.major === base.major && actual.minor === base.minor;
  }

  const compMatch = /^(>=|<=|>|<|=)(.+)$/.exec(token);
  if (compMatch) {
    const op = compMatch[1];
    const target = parseSemver(compMatch[2] ?? '');
    if (!target) {
      throw new Error(`LumenKit: invalid semver range "${token}".`);
    }
    if (actual.prerelease !== null && target.prerelease === null) {
      return false;
    }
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

  const exact = parseSemver(token);
  if (!exact) {
    throw new Error(`LumenKit: unsupported or invalid semver range "${token}".`);
  }
  return compareSemver(actual, exact) === 0;
}

/**
 * Evaluates whether `version` satisfies a semver range expression.
 * Supports `*`, exact (`1.2.3`), caret (`^1.2.3`), tilde (`~1.2.3`),
 * X-ranges (`1.x`, `1.2.x`), comparators (`>=`, `>`, `<=`, `<`, `=`),
 * space-separated AND sets (`>=1.0.0 <2.0.0`), and `||` OR sets (`^1.0.0 || ^2.0.0`).
 *
 * Prerelease versions do not match ranges unless the comparator targets the
 * same `[major, minor, patch]` tuple with a prerelease tag.
 * Throws on invalid/unrecognized range syntax instead of silently returning `false`.
 */
export function satisfiesSemver(version: string, range: string): boolean {
  const trimmed = range.trim();
  if (trimmed === '' || trimmed === '*' || trimmed === 'latest') {
    const parsed = parseSemver(version);
    return parsed !== null && parsed.prerelease === null;
  }

  const actual = parseSemver(version);
  if (!actual) return false;

  const orClauses = trimmed.split('||').map((c) => c.trim());
  for (const clause of orClauses) {
    if (clause.length === 0) {
      throw new Error(`LumenKit: invalid semver range "${range}".`);
    }
    // Normalize spaces after operators like ">= 1.0.0" -> ">=1.0.0"
    const normalized = clause.replace(/(>=|<=|>|<|=)\s+/g, '$1');
    const tokens = normalized.split(/\s+/);
    const allMatch = tokens.every((tok) => matchesSingleComparator(actual, tok));
    if (allMatch) return true;
  }

  return false;
}
