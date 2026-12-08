# Dot

Dot is a local AI chatbot built with React, ASP.NET Core, and Ollama. It supports follow-up questions and Markdown replies with highlighted code. Conversations reset when you reload the page.

## Backend authentication

Set `ConnectionStrings__Dot` to your PostgreSQL connection string and `GROQ_API_KEY` to your API key in the environment. Apply the Identity migration and run the HTTPS profile.

```powershell
dotnet tool install --global dotnet-ef --version 10.0.15
dotnet ef database update --project API/Dot.csproj
dotnet run --project API/Dot.csproj --launch-profile https
```

Fetch `GET /api/auth/csrf` and send its token as the `X-CSRF-TOKEN` header on POST requests, keeping the cookies in the same client. Register and log in with a JSON body containing `email` and `password`. Fetch a fresh CSRF token after login. Both chat endpoints require the session cookie and a CSRF token. The React sign-in flow and chat history are still pending.

With a disposable PostgreSQL database and the API running, run `./API.Tests/Test-Authentication.ps1 -BaseUrl https://localhost:7165` in PowerShell 7.

## API rate limits

| Configuration key under `RateLimits` | Default | Scope |
| --- | --- | --- |
| `LoginPerMinute` | 10 | Per client IP |
| `RegistrationPerHour` | 5 | Per client IP |
| `ChatPerMinutePerUser` | 10 | Per authenticated account across both message routes |
| `ConcurrentChatPerUser` | 1 | Per authenticated account across both message routes |
| `ConcurrentChatTotal` | 8 | Across all accounts and both message routes |
| `ChatRequestsPer24Hours` | 500 | Across all accounts and both message routes |

Override a limit with an environment variable such as `RateLimits__ChatRequestsPer24Hours=250`. Rejected requests receive HTTP 429 and include `Retry-After` when the limiter can estimate a retry time. Chat requests are rejected immediately at capacity, and a stream holds its concurrency slot until the request ends.

The 24-hour allowance uses a fixed window and counts requests admitted by the limiter, including replays of saved replies and requests that fail downstream. The allowance is local to the API process and resets when it restarts. Use a shared limiter for multiple replicas and a separate budget control for token usage or spending.

For a direct Internet-facing Nginx proxy, set `ReverseProxy__KnownProxy` to the proxy IP as seen by the API, and have Nginx overwrite incoming forwarding headers in its API location:

```nginx
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
```

Restrict direct access to the API port to the trusted proxy. Verify client IP separation after deploying.

## Chat message and reply limits

New chat messages are limited to 12,000 characters. Groq can generate up to 4,096 completion tokens per reply by default. Set `Groq__MaxCompletionTokens` to override that value. If Groq reports that it reached the completion limit, Popuq keeps the available reply text and adds a notice.

`Groq__ContextTokenBudget` defaults to 49,152. The API subtracts the completion limit and 1,024 tokens for provider overhead, then fits the new message and as many recent complete turns as it can into the remaining input budget. It estimates input conservatively using UTF-8 bytes plus an allowance for each message. Use a context budget within the configured model's context window. Older turns are still available in the saved transcript.

## Conversation transcripts

`GET /api/conversations/{id}` returns the latest 25 turns by default. Pass `limit` from 1 to 100 to change the page size. Each page is ordered oldest to newest. When `nextBefore` is present, pass its string value as the `before` query parameter to fetch the next older page. A null cursor means there are no older turns.

## Chat retries

Use the same request ID and message text when retrying a turn. Both chat routes share a PostgreSQL transaction-level lock for the turn. An attempt that reaches the API while the same turn is generating can receive HTTP 409. Once the answer is saved, the same request ID replays it. Each active generation holds a database connection until its transaction ends.

Set `DOT_TEST_POSTGRES` to a disposable PostgreSQL connection string to run the chat retry integration tests. The tests apply migrations and seed test conversations in that database.

Provider errors before streaming return HTTP problem details. A provider timeout returns 504, upstream throttling or unavailability returns 503 with `Retry-After` when known, and other provider or response failures return 502. If a stream has started, a provider failure ends it with an `error` event. Failed attempts leave the turn pending so the same request ID can be retried.

## Run locally

You need the .NET 10 SDK, Node.js 22.12+ (or 20.19+ on Node 20), and Ollama.

1. Start Ollama and run `ollama pull qwen3:1.7b`.
2. From the repository root, run the API in PowerShell. Skip the first line if Ollama is on port 11435.

   ```powershell
   $env:Ollama__BaseUrl = 'http://localhost:11434'
   dotnet run --project API/Dot.csproj --launch-profile http
   ```

3. In a second terminal, start the frontend.

   ```sh
   cd Frontend
   npm ci
   npm run dev
   ```

Open [localhost:5173](http://localhost:5173). Vite forwards chat requests to the API on port 5095. For the HTTPS launch profile, see the [frontend setup](Frontend/README.md).
