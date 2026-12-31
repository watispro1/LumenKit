# Contributing to LumenKit

Thanks for your interest in contributing to **LumenKit**!

## Development Setup

Requirements:
- Node.js 20+ (22+ recommended)
- npm 10+

```bash
git clone https://github.com/watispro1/LumenKit.git
cd LumenKit
npm install
```

## Scripts

- `npm run typecheck` — Strict TypeScript check (`tsc --noEmit`)
- `npm test` — Run the offline Vitest test suite
- `npm run test:watch` — Run Vitest in watch mode
- `npm run build` — Build dual ESM/CJS outputs and `.d.ts` / `.d.cts` declarations via `tsup`
- `npm run prepublishOnly` — Full release gate (`clean` → `typecheck` → `test` → `build`)

## Coding Standards

- **Strict TypeScript**: No `any`. Prefer `unknown`, generics, and discriminated unions.
- **Zero runtime dependencies**: `discord.js` is the only required peer dependency. Optional framework adapters must remain duck-typed with zero runtime imports of host frameworks.
- **Zero side-effects on import**: Nothing should attach listeners, open files, or mutate globals on `import`.
- **JSDoc**: Document all exported symbols, interfaces, and options.
- **Offline tests**: Every new feature or bugfix should include Vitest unit tests using `lumenkit/testing` (no live Discord token required).

## Pull Requests

1. Fork the repository and create a branch from `main`.
2. Make your changes with tests and documentation updates.
3. Verify `npm run prepublishOnly` passes cleanly.
4. Open a pull request describing the change and why it is needed.
