# Frontend

This React and TypeScript application uses Vite. [`src/`](src/README.md) is organized by feature and responsibility; [`public/`](public/README.md) contains static assets. Vite configuration and the npm package manifest live here.

Run `npm test`, `npm run lint`, `npm run format:check`, or `npm run build` from this directory. See the [project README](../README.md) for setup and the backend development workflow.

## Temporary TypeScript compatibility

`typescript-eslint` currently requires the TypeScript 6 JavaScript API, while
the frontend build and CI type-check with TypeScript 7. The `typescript`
dependency aliases `@typescript/typescript6` for ESLint; `@typescript/native`
aliases TypeScript 7 and provides the `tsc` command. The TypeScript 6 compiler
is available separately as `tsc6`. This follows the
[typescript-eslint side-by-side guidance](https://typescript-eslint.io/blog/native-typescript-backends/).
Linting and type-checking therefore use different TypeScript versions.

Once `typescript-eslint` supports TypeScript 7 without the TypeScript 6 API,
remove `@typescript/native`, restore `typescript` to the supported TypeScript 7
package, and regenerate the lockfile with npm. Confirm `npm ci`,
`npm exec -- tsc --version`, `npm run lint`, `npm run build`, and `npm test`
before removing this section.
