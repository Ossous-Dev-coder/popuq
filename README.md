<p align="center">
  <img src="Frontend/public/popuq-logo.png" width="72" height="72" alt="Popuq logo">
</p>
<h1 align="center">Popuq</h1>
<p align="center">A free chat app for open-weight AI models.</p>
<p align="center">
  <a href="https://github.com/Ossous-Dev-coder/popuq/actions/workflows/ci.yml"><img src="https://github.com/Ossous-Dev-coder/popuq/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
</p>
<p align="center">
  <a href="#features">Features</a> ·
  <a href="#models">Models</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#project-structure">Project structure</a> ·
  <a href="#tests-and-ci">Tests and CI</a>
</p>

![Landing page with a sample coding conversation](docs/screenshots/landing.jpg)

## Features

- **Switch models in the same conversation.** Pick a model next to Send. If a model rejects a request, choose another and retry the same prompt.
- **Read replies as they arrive.** Popuq streams text, renders tables, highlights code, and keeps your reading position while the reply grows.
- **Return to saved conversations.** Sign in to reopen your chats. Older messages load in pages.

![Chat workspace with saved conversations in the sidebar, a Markdown table in the reply, and the model picker in the composer](docs/screenshots/chat.jpg)

## Models

Popuq sends prompts to GroqCloud. The three models ship with downloadable weights under Apache 2.0. Model availability depends on the GroqCloud project behind the API key.

| Model | Where to start |
| --- | --- |
| **GPT-OSS 20B** · Default | Quick explanations, outlines, and short drafts. |
| **GPT-OSS 120B** | Multi-step coding and more detailed reasoning. |
| **Qwen3.8 27B** | Multilingual writing and another perspective on code. |

[OpenAI GPT-OSS model card](https://openai.com/index/gpt-oss-model-card/) · [Qwen3.8 27B model card](https://huggingface.co/Qwen/Qwen3.8-27B)

## Quick start

You’ll need the **.NET 10 SDK**, **Node.js 24**, **PostgreSQL**, and a [GroqCloud API key](https://console.groq.com/keys). The commands below use PowerShell 7. Docker is optional if you already have a PostgreSQL database and credentials.

### 1. Clone the repository

```powershell
git clone https://github.com/Ossous-Dev-coder/popuq.git
cd popuq
```

### 2. Set up PostgreSQL and the API

To start a local PostgreSQL 18 database with Docker, run the following once. It binds PostgreSQL to localhost and stores its data in a named volume. On later runs, start the same container with `docker start popuq-dev-db`. [PostgreSQL on Docker](https://docs.docker.com/guides/postgresql/immediate-setup-and-data-persistence/)

```powershell
$env:POSTGRES_PASSWORD = [Guid]::NewGuid().ToString('N')
docker run -d --name popuq-dev-db --publish 127.0.0.1:55432:5432 `
  --env POSTGRES_USER=popuq --env POSTGRES_DB=popuq --env POSTGRES_PASSWORD `
  --volume popuq-dev-data:/var/lib/postgresql postgres:18

dotnet user-secrets set "ConnectionStrings:Dot" `
  "Host=localhost;Port=55432;Database=popuq;Username=popuq;Password=$env:POSTGRES_PASSWORD" `
  --project API/Dot.csproj
Remove-Item Env:POSTGRES_PASSWORD
```

If you already have a database, set `ConnectionStrings:Dot` with your own connection string instead. Keep your database credentials and Groq key in local user secrets or environment variables.

```powershell
dotnet user-secrets set "GROQ_API_KEY" (Read-Host "Groq API key" -MaskInput) --project API/Dot.csproj
dotnet dev-certs https --trust
```

Install the EF Core CLI once if `dotnet ef --version` is unavailable.

```powershell
dotnet tool install --global dotnet-ef --version 10.0.15
```

After PostgreSQL is ready, apply migrations and start the API.

```powershell
dotnet ef database update --project API/Dot.csproj -- --environment Development
dotnet run --project API/Dot.csproj --launch-profile https
```

The API listens on HTTPS port 7165. Open the [development Swagger UI](https://localhost:7165/swagger) to browse its routes.

### 3. Start the frontend

In a second terminal, from the repository root:

```powershell
cd Frontend
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173), create an account, and sign in. Vite proxies `/api` to the HTTPS API by default. Use `DOT_API_PROXY_TARGET` if your API runs on another port and leave `VITE_API_BASE_URL` empty when using the proxy.

## Project structure

| Path | What it contains |
| --- | --- |
| [`Frontend/`](Frontend/) | React and TypeScript UI built with Vite and Tailwind CSS. |
| [`API/`](API/) | ASP.NET Core API, Identity authentication, GroqCloud integration, and EF Core migrations. |
| [`API.Tests/`](API.Tests/) | Backend tests and the PowerShell authentication smoke test. |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | GitHub Actions checks and AWS deployment. |

The browser calls the ASP.NET Core API using an authenticated session cookie. The API stores accounts and conversation turns in PostgreSQL, sends recent conversation context to GroqCloud, and streams the reply back as server-sent events. The Groq key stays on the server.

### Configuration

| Environment variable | Purpose |
| --- | --- |
| `ConnectionStrings__Dot` | PostgreSQL connection string. Equivalent to `ConnectionStrings:Dot` in user secrets. |
| `GROQ_API_KEY` | Server-side GroqCloud API key. |
| `Groq__Model` | Default model ID. Defaults to `openai/gpt-oss-20b`. |
| `Groq__MaxCompletionTokens` | Maximum tokens per reply. Defaults to 4,096. |
| `Groq__ContextTokenBudget` | Context budget before reserving room for the reply and provider overhead. Defaults to 49,152. |
| `ReverseProxy__KnownProxy` | IP address from which the API accepts forwarded client and scheme headers. |

The model menu is configured under `Groq:ChatModels` in [`API/appsettings.json`](API/appsettings.json). The API limits prompts to 12,000 characters and selects recent complete turns that fit within the configured context budget. Older turns remain in the saved transcript.

<details>
<summary>API routes and rate limits</summary>

Use the development Swagger UI to explore the API. Obtain a CSRF token from `GET /api/auth/csrf` before sending POST requests and pass it in `X-CSRF-TOKEN` with the associated cookies. Fetch a fresh token after signing in.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/models` | Get the model catalog and default model. |
| `GET /api/conversations` | List conversations for the signed-in account. |
| `POST /api/conversations` | Create a conversation. |
| `GET /api/conversations/{id}` | Read the latest transcript page. Pass the returned `nextBefore` cursor as `before` to load earlier turns. |
| `POST /api/conversations/{id}/messages/stream` | Send a prompt and receive an SSE reply. |
| `POST /api/conversations/{id}/messages` | Send a prompt and receive a single JSON reply. |

Retry a failed message with the same `requestId` and `content`. A successful attempt saves the answer, and another request with the same ID replays it.

By default, chat allows 10 requests per minute and one in-flight reply per account, with eight concurrent replies and 500 admitted requests per 24-hour window across the API process. Login allows 10 requests per minute per IP and registration allows five per hour per IP. Configure these limits under `RateLimits`. Throttled requests return HTTP 429 and include `Retry-After` when a delay is available. The limits are process-local and reset on restart.

</details>

## Tests and CI

```powershell
# Repository root
dotnet test Dot.slnx

# Frontend
cd Frontend
npm ci
npm test
npm run lint
npm run build
```

Set `DOT_TEST_POSTGRES` to a **disposable** PostgreSQL connection string to run the database integration tests. With the API running against a disposable database, run `./API.Tests/Test-Authentication.ps1 -BaseUrl https://localhost:7165` from the repository root for an authentication smoke test.

GitHub Actions runs the API and frontend checks on pull requests to `main` and on every push to `main`, including README-only pushes. After the checks pass on a push, the workflow builds commit-tagged Docker images, pushes them to Amazon ECR, and deploys to EC2 with AWS Systems Manager. [View the workflow](.github/workflows/ci.yml)

When serving Popuq behind Nginx, serve the frontend over HTTPS and proxy `/api` to ASP.NET Core on the same origin. Set `ReverseProxy__KnownProxy` to the proxy IP as seen by the API and restrict direct access to the API port. At the public edge, overwrite `X-Forwarded-For` and `X-Forwarded-Proto` with values from the incoming connection.

The API exposes `/health/live` for process liveness and `/health/ready` for PostgreSQL connectivity on its private HTTP port. Readiness returns `200 Healthy` or `503 Unhealthy`. The API image uses readiness for its Docker health check, which Compose waits on during deployment. The database probe does not call Groq.

Set the GitHub Actions repository variable `PUBLIC_BASE_URL` to the public HTTPS origin before deploying. After Compose reports the API healthy, the workflow checks `/api/health/ready` through Nginx over HTTPS. Preserve the `/api` prefix in the proxy and let the API service inherit the image health check.
