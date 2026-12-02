<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

<!-- END:nextjs-agent-rules -->

# vinext project rules

This project uses vinext and Vite instead of the standard Next.js development and build system. It is deployed to Cloudflare Workers.

## Framework compatibility

- Preserve compatibility with the Next.js App Router and vinext.
- Check the vinext documentation before introducing new Next.js APIs, features, or third-party libraries.
- Do not assume that every Next.js feature or package behaves identically under vinext.
- Do not introduce OpenNext-specific dependencies or configuration.
- Do not use `@next/third-parties` without verifying compatibility with vinext.
- Preserve the existing Google Analytics implementation unless a change is required.

## Configuration

- `vite.config.ts`: vinext, Vite, and caching configuration.
- `cloudflare.config.ts`: Cloudflare Workers configuration.
- `next.config.ts`: Next.js-compatible application configuration.
- `public/_headers`: HTTP headers for static assets.

Do not modify caching, deployment settings, environment variables, or Cloudflare bindings unless required by the task.

Do not commit secrets or local environment files.

Do not deploy to Cloudflare without explicit authorization.

## Validation

After modifying frontend code, run the relevant checks:

```bash
npm run lint
npm run cf-typegen
npm run typecheck
npm run build
```

Do not weaken existing ESLint rules or TypeScript compiler options merely to make checks pass.

Do not manually modify generated build artifacts or generated type definitions.

## References

- https://vinext.dev/docs
- https://github.com/cloudflare/vinext
- https://vite.dev/guide/
- https://nextjs.org/docs
- https://developers.cloudflare.com/workers/