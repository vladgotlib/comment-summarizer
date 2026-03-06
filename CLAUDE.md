# Comment Summarizer — Chrome Extension

Chrome Extension (Manifest V3) that summarizes comments on Reddit threads and YouTube videos using the Claude API. Uses a **provider pattern** — each service (Reddit, YouTube) is a provider object in `background.js` with its own fetch logic, system prompt, and comment formatting, feeding into a shared Claude summarization pipeline. No build step, no dependencies — just 4 source files + icons. Extension source lives in the `comment-summarizer-extension/` subdirectory.

## Architecture

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest. Permissions: `activeTab`, `storage`, `tabs`. Host permissions for `reddit.com` (www + old), `api.anthropic.com`, and `googleapis.com`. |
| `popup.html` | Single-file UI with inline CSS. 4 views: setup, loading, result, error. Dark warm theme (`--bg: #1a1714`). Google Fonts: Instrument Serif, Source Serif 4, JetBrains Mono. |
| `popup.js` | UI logic. Detects active tab URL via `detectProvider()`, manages API keys via `chrome.storage.local` (`claude_api_key`, `google_api_key`), sends `SUMMARIZE` message to background, listens for `PROGRESS`/`THREAD_INFO`/`DONE`/`ERROR` messages. Includes a basic regex-based markdown renderer. |
| `background.js` | Service worker. Provider registry (`PROVIDERS`) with Reddit and YouTube providers. Each provider fetches comments, formats them, and feeds into shared Claude summarization pipeline. Supports multi-batch summarization with a merge step. |

## Data Flow

1. Popup detects a supported URL from the active tab via `detectProvider()` (Reddit: `reddit.com` + `/comments/`; YouTube: `youtube.com/watch` or `youtu.be`).
2. Popup sends `{type: "SUMMARIZE", provider, url, apiKeys}` to background via `chrome.runtime.sendMessage`.
3. Background looks up the provider from `PROVIDERS[provider]` and calls `provider.fetchThread(url, apiKeys, sendProgress)`.
4. **Reddit**: Fetches `https://www.reddit.com/<path>.json?limit=500&depth=100&sort=top`. Walks comment tree recursively. AutoModerator filtered out. Bodies truncated to 1000 chars, selftext to 2000.
5. **YouTube**: Fetches video metadata via YouTube Data API v3 (`videos` endpoint), then paginates `commentThreads` endpoint (up to 100 top-level comments, sorted by relevance). Requires Google API key.
6. Comments are chunked (~80k tokens/chunk, estimated at 4 chars/token). Each chunk is sent to Claude API with provider-specific system prompt and max_tokens.
7. Background streams progress back to popup via `chrome.runtime.sendMessage` (`PROGRESS`, `THREAD_INFO`, `DONE`, `ERROR`).
8. If multiple chunks exist: each gets a partial summary, then a final merge call produces the combined result.

## Claude API Usage

- Model: `claude-haiku-4-5-20251001`
- `max_tokens`: 512
- API version header: `anthropic-version: 2023-06-01`
- CORS header: `anthropic-dangerous-direct-browser-access: true`
- Reddit system prompt requests 3-4 sentence prose summaries with no headers/bullets/lists.
- YouTube system prompt requests structured summary: overall sentiment, key themes, notable comments, controversies.

## Development

- **No build system** — edit files directly, reload in `chrome://extensions` (enable Developer mode).
- Extension source files are in `comment-summarizer-extension/`.
- Claude API key stored in `chrome.storage.local` under key `claude_api_key`.
- Google API key stored in `chrome.storage.local` under key `google_api_key`.
- Popup width is fixed at 640px (`body { width: 640px }`).

## Message Protocol (popup <-> background)

| Direction | Type | Payload |
|---|---|---|
| popup -> bg | `SUMMARIZE` | `{provider, url, apiKeys: {claude_api_key, google_api_key?}}` |
| bg -> popup | `PROGRESS` | `{text}` |
| bg -> popup | `THREAD_INFO` | `{thread: {provider, title, source, author, score, num_comments, commentsFetched}}` |
| bg -> popup | `DONE` | `{summary}` |
| bg -> popup | `ERROR` | `{error}` |

## Adding Future Providers

1. Add provider entry to `PROVIDERS` in `background.js`
2. Add URL detection case in `detectProvider()` in `popup.js`
3. Add domain to `host_permissions` in `manifest.json`
4. If new API key needed: add conditional input section in `popup.html`, wire in `popup.js`
