# Comment Summarizer

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A Chrome extension that summarizes comment sections on **Reddit threads** and **YouTube videos** using the Claude API. Get the gist of any discussion in seconds.

## Features

- **Reddit support** — summarizes comment threads on any Reddit post
- **YouTube support** — summarizes comment sections on any YouTube video
- **AI-powered** — uses Claude (Haiku) to distill hundreds of comments into a concise paragraph
- **Multi-batch** — automatically chunks large threads and merges partial summaries
- **Minimal** — no build step, no dependencies, just 4 source files + icons

## Installation

1. Clone or download this repository
2. Open `chrome://extensions` in Chrome
3. Enable **Developer mode** (top-right toggle)
4. Click **Load unpacked** and select the `comment-summarizer-extension/` folder

## Setup

- **Claude API key** (required) — get one from [console.anthropic.com](https://console.anthropic.com/). The extension will prompt you to enter it on first use.
- **Google API key** (required for YouTube) — get one from [console.cloud.google.com](https://console.cloud.google.com/) with the YouTube Data API v3 enabled. Only needed if you want to summarize YouTube comments.

API keys are stored locally in your browser via `chrome.storage.local` and are never sent anywhere except their respective APIs.

## How It Works

1. Navigate to a Reddit thread or YouTube video
2. Click the extension icon — it auto-detects the page
3. The extension fetches comments via the site's API
4. Comments are sent to Claude for summarization
5. A concise summary appears in the popup

## Supported Sites

| Site | URL Pattern | API Key Needed |
|------|-------------|----------------|
| Reddit | `reddit.com/r/.../comments/...` | Claude only |
| YouTube | `youtube.com/watch?v=...` | Claude + Google |

## License

[MIT](LICENSE)
