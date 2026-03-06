// background.js — Service worker for Comment Summarizer (Reddit + YouTube)

// ── Provider registry ────────────────────────────────────────────

const PROVIDERS = {
  reddit: {
    name: "Reddit",
    systemPrompt: `You are an expert content synthesizer. Distill Reddit threads into a concise paragraph of 3-4 sentences. Capture the overall consensus, key disagreements, and the most notable takeaway. Write in clear, flowing prose. Output ONLY the paragraph — start directly with the first sentence. Never include titles, headers, labels, bullet points, or any markdown formatting.`,
    maxTokens: 512,
    fetchThread: fetchRedditThread,
    buildHeader: buildRedditHeader,
    formatComment: formatRedditComment,
  },
  youtube: {
    name: "YouTube",
    systemPrompt: `You are an expert content synthesizer. Distill YouTube comment sections into a concise paragraph of 4 to 5 sentences. Capture the overall sentiment, key themes and disagreements, and the most notable or representative viewer reactions. Prioritize comments with high like counts — these represent widely shared opinions. Write in clear, flowing prose. Output ONLY the paragraph — start directly with the first sentence. Never include titles, headers, labels, bullet points, or any markdown formatting.`,
    maxTokens: 512,
    fetchThread: fetchYouTubeThread,
    buildHeader: buildYouTubeHeader,
    formatComment: formatYouTubeComment,
  },
};

// ── Reddit provider ──────────────────────────────────────────────

function extractRedditPath(url) {
  try {
    const u = new URL(url.trim());
    if (!u.hostname.includes("reddit.com")) return null;
    let path = u.pathname;
    if (path.endsWith("/")) path = path.slice(0, -1);
    return path;
  } catch {
    return null;
  }
}

async function fetchRedditThread(url, apiKeys, sendProgress) {
  sendProgress("Fetching Reddit thread...");

  const path = extractRedditPath(url);
  if (!path) throw new Error("Not a valid Reddit URL");

  const jsonUrl = `https://www.reddit.com${path}.json?limit=500&depth=100&sort=top`;
  const res = await fetch(jsonUrl, {
    headers: { "User-Agent": "RedditSynthesizer/1.0" },
  });

  if (!res.ok) throw new Error(`Reddit returned ${res.status}. Is the thread public?`);
  const data = await res.json();

  const post = data[0]?.data?.children?.[0]?.data || {};
  const comments = [];

  function walk(children, depth = 0) {
    if (!children) return;
    for (const child of children) {
      if (child.kind === "more") continue;
      const d = child.data;
      if (d.body && d.author !== "AutoModerator") {
        comments.push({
          author: d.author,
          body: d.body.slice(0, 1000),
          score: d.score,
          depth,
        });
      }
      if (d.replies?.data?.children) {
        walk(d.replies.data.children, depth + 1);
      }
    }
  }

  walk(data[1]?.data?.children || []);

  return {
    provider: "reddit",
    title: post.title || "Unknown Thread",
    source: post.subreddit_prefixed || "r/unknown",
    author: post.author || "unknown",
    selftext: (post.selftext || "").slice(0, 2000),
    score: post.score || 0,
    num_comments: post.num_comments || comments.length,
    url: url.trim(),
    comments,
  };
}

function buildRedditHeader(thread) {
  return `Reddit Thread: "${thread.title}"
Subreddit: ${thread.source} | Posted by: u/${thread.author} | Score: ${thread.score} | Comments: ${thread.num_comments}
${thread.selftext ? `\nOriginal Post:\n${thread.selftext}` : ""}`;
}

function formatRedditComment(c, i) {
  return `[${i + 1}] u/${c.author} (score: ${c.score}, depth: ${c.depth}): ${c.body}`;
}

// ── YouTube provider ─────────────────────────────────────────────

function extractVideoId(url) {
  try {
    const u = new URL(url.trim());
    if (u.hostname.includes("youtube.com") && u.pathname === "/watch") {
      return u.searchParams.get("v");
    }
    if (u.hostname === "youtu.be") {
      return u.pathname.slice(1);
    }
  } catch {}
  return null;
}

async function fetchYouTubeComments(videoId, googleApiKey, targetCount, onProgress) {
  const comments = [];
  let nextPageToken = null;
  let page = 0;

  while (comments.length < targetCount) {
    const params = new URLSearchParams({
      part: "snippet",
      videoId,
      key: googleApiKey,
      maxResults: "100",
      order: "relevance",
      textFormat: "plainText",
    });

    if (nextPageToken) {
      params.set("pageToken", nextPageToken);
    }

    const resp = await fetch(
      `https://www.googleapis.com/youtube/v3/commentThreads?${params}`
    );

    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      const reason =
        body?.error?.errors?.[0]?.reason ||
        body?.error?.message ||
        `HTTP ${resp.status}`;

      if (resp.status === 403 && reason.includes("commentsDisabled")) {
        throw new Error("Comments are disabled on this video.");
      }
      throw new Error(`YouTube API error: ${reason}`);
    }

    const data = await resp.json();
    for (const item of data.items || []) {
      if (comments.length >= targetCount) break;
      const snippet = item.snippet?.topLevelComment?.snippet;
      if (!snippet) continue;

      comments.push({
        author: snippet.authorDisplayName || "Unknown",
        body: snippet.textDisplay || "",
        score: snippet.likeCount || 0,
        depth: 0,
        replyCount: item.snippet?.totalReplyCount || 0,
      });
    }

    page++;
    onProgress(`Loaded ${comments.length} comments (page ${page})...`);

    nextPageToken = data.nextPageToken;
    if (!nextPageToken) break;
  }

  return comments;
}

async function fetchYouTubeVideoMeta(videoId, googleApiKey) {
  const params = new URLSearchParams({
    part: "snippet,statistics",
    id: videoId,
    key: googleApiKey,
  });

  const resp = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?${params}`
  );

  if (!resp.ok) return { title: "", channel: "", commentCount: 0 };

  const data = await resp.json();
  const item = data.items?.[0];

  return {
    title: item?.snippet?.title || "",
    channel: item?.snippet?.channelTitle || "",
    commentCount: parseInt(item?.statistics?.commentCount || "0", 10),
  };
}

async function fetchYouTubeThread(url, apiKeys, sendProgress) {
  const videoId = extractVideoId(url);
  if (!videoId) throw new Error("Not a valid YouTube URL");

  const googleApiKey = apiKeys.google_api_key;
  if (!googleApiKey) throw new Error("Google API key is required for YouTube");

  sendProgress("Fetching video info...");
  const meta = await fetchYouTubeVideoMeta(videoId, googleApiKey);

  const comments = await fetchYouTubeComments(videoId, googleApiKey, 100, sendProgress);

  return {
    provider: "youtube",
    title: meta.title || "Unknown Video",
    source: meta.channel ? `YouTube: @${meta.channel}` : "YouTube",
    author: meta.channel || "unknown",
    selftext: "",
    score: null,
    num_comments: meta.commentCount || comments.length,
    url: url.trim(),
    comments,
  };
}

function buildYouTubeHeader(thread) {
  return `YouTube Video: "${thread.title}"
Channel: ${thread.source} | Total Comments: ${thread.num_comments}`;
}

function formatYouTubeComment(c, i) {
  const likes = c.score > 0 ? ` [${c.score} likes]` : "";
  const replies = c.replyCount > 0 ? ` [${c.replyCount} replies]` : "";
  return `${i + 1}. ${c.author}: ${c.body}${likes}${replies}`;
}

// ── Claude summarization pipeline ────────────────────────────────

function buildChunks(thread, provider, maxTokensPerChunk = 80000) {
  const header = provider.buildHeader(thread);

  const commentTexts = thread.comments.map((c, i) =>
    provider.formatComment(c, i)
  );

  const chunks = [];
  let current = [];
  let currentLen = 0;
  const headerLen = header.length / 4;

  for (const ct of commentTexts) {
    const tLen = ct.length / 4;
    if (currentLen + tLen > maxTokensPerChunk - headerLen - 2000) {
      chunks.push(current);
      current = [];
      currentLen = 0;
    }
    current.push(ct);
    currentLen += tLen;
  }
  if (current.length > 0) chunks.push(current);

  return { header, chunks };
}

async function callClaude(apiKey, systemPrompt, userContent, maxTokens = 512) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: "user", content: userContent }],
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Claude API error ${res.status}`);
  }
  const data = await res.json();
  return data.content.map((b) => b.text || "").join("\n");
}

async function summarize(apiKey, thread, provider, sendProgress) {
  const { header, chunks } = buildChunks(thread, provider);

  if (chunks.length === 1) {
    sendProgress(`Analyzing all ${thread.comments.length} comments...`);
    return await callClaude(
      apiKey,
      provider.systemPrompt,
      `${header}\n\nHere are ALL ${thread.comments.length} comments. Distill the entire discussion into a single paragraph of 3-4 sentences.\n\n${chunks[0].join("\n\n")}`,
      provider.maxTokens
    );
  }

  const partials = [];
  for (let i = 0; i < chunks.length; i++) {
    sendProgress(`Analyzing batch ${i + 1} of ${chunks.length}...`);
    const partial = await callClaude(
      apiKey,
      provider.systemPrompt,
      `${header}\n\nBatch ${i + 1} of ${chunks.length}. Distill the key points from these comments into 2-3 sentences:\n\n${chunks[i].join("\n\n")}`,
      provider.maxTokens
    );
    partials.push(partial);
  }

  sendProgress("Synthesizing final summary...");
  return await callClaude(
    apiKey,
    provider.systemPrompt,
    `${header}\n\nBelow are ${partials.length} partial summaries from different sections of the same thread. Merge into ONE concise paragraph of 3-4 sentences. Start directly with the first sentence — no titles, headers, or lists.\n\n${partials.map((s, i) => `--- SECTION ${i + 1} ---\n${s}`).join("\n\n")}`,
    provider.maxTokens
  );
}

// ── Message handler ──────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "SUMMARIZE") {
    const { provider: providerName, url, apiKeys } = msg;
    const provider = PROVIDERS[providerName];

    if (!provider) {
      chrome.runtime.sendMessage({
        type: "ERROR",
        error: `Unknown provider: ${providerName}`,
      });
      return true;
    }

    (async () => {
      try {
        const sendProgress = (text) => {
          chrome.runtime.sendMessage({ type: "PROGRESS", text });
        };

        const thread = await provider.fetchThread(url, apiKeys, sendProgress);

        if (thread.comments.length === 0) {
          throw new Error("No comments found.");
        }

        chrome.runtime.sendMessage({
          type: "THREAD_INFO",
          thread: {
            provider: thread.provider,
            title: thread.title,
            source: thread.source,
            author: thread.author,
            score: thread.score,
            num_comments: thread.num_comments,
            commentsFetched: thread.comments.length,
          },
        });

        const summary = await summarize(
          apiKeys.claude_api_key,
          thread,
          provider,
          sendProgress
        );

        chrome.runtime.sendMessage({ type: "DONE", summary });
      } catch (err) {
        chrome.runtime.sendMessage({
          type: "ERROR",
          error: err.message || "Something went wrong",
        });
      }
    })();

    return true;
  }
});
