# Dot frontend

## Local setup

1. Follow the [API setup](../README.md#2-set-up-postgresql-and-the-api) to configure PostgreSQL, apply migrations, and start the backend with the HTTPS launch profile.
2. In `Frontend`, run `npm ci` and `npm run dev`.
3. Open the Vite URL using `localhost`. Register an account, then sign in to chat.

Vite forwards `/api` to `https://localhost:7165` by default. If an existing `.env.local` sets `DOT_API_PROXY_TARGET`, check that it points to your API's HTTPS URL. Keep `VITE_API_BASE_URL` empty when using the proxy.

## Verification and deployment

Run `npm test`, `npm run lint`, and `npm run build` in `Frontend`. The build includes TypeScript checks.

Serve `dist` over HTTPS and forward `/api` to ASP.NET Core on the same origin in production. The Vite development proxy is only available during development.
