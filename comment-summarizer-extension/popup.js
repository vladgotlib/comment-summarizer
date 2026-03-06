// popup.js — UI logic for Comment Summarizer

const $ = (s) => document.querySelector(s);

// ── State ────────────────────────────────────────────────────────
let detectedUrl = null;
let detectedProvider = null; // "reddit" | "youtube" | null
let savedApiKey = null;
let savedGoogleKey = null;
let threadInfo = null;
let previousView = null;

// ── Provider detection ───────────────────────────────────────────
function detectProvider(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname.includes("reddit.com") && url.includes("/comments/")) return "reddit";
    if ((u.hostname.includes("youtube.com") && u.pathname === "/watch") || u.hostname === "youtu.be") return "youtube";
  } catch {}
  return null;
}

// ── Elements (set after DOM ready) ───────────────────────────────
let els = {};

function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  const el = document.getElementById("view-" + name);
  if (el) el.classList.add("active");
}

function renderMarkdown(text) {
  if (!text) return "";
  return text
    .replace(/^### (.+)$/gm, "<h3>$1</h3>")
    .replace(/^## (.+)$/gm, "<h2>$1</h2>")
    .replace(/^(---|___|\*\*\*)$/gm, "<hr>")
    .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/^> (.+)$/gm, "<blockquote>$1</blockquote>")
    .replace(/^[-*] (.+)$/gm, "<li>$1</li>")
    .replace(/^\d+\. (.+)$/gm, "<li>$1</li>")
    .replace(/((?:<li>.*<\/li>\n?)+)/g, "<ul>$1</ul>")
    .replace(/^(?!<[hublor])((?!<).+)$/gm, "<p>$1</p>")
    .replace(/\n{2,}/g, "\n");
}

function buildThreadCard(info) {
  return '<div class="thread-info-card">' +
    '<span class="sub">' + (info.source || "") + '</span>' +
    '<span class="title">' + (info.title || "") + '</span>' +
    '<span class="stats">' + (info.commentsFetched || 0) + ' comments</span>' +
    '</div>';
}

function showUnsupported() {
  els.keyInputArea.style.display = "none";
  els.keySavedArea.style.display = "none";
  els.googleKeySection.style.display = "none";
  els.notSupported.style.display = "block";
}

// ── Init ─────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async function () {
  // Grab all elements
  els = {
    keyInput: $("#apiKey"),
    keyInputArea: $("#key-input-area"),
    keySavedArea: $("#key-saved-area"),
    toggleKey: $("#toggleKey"),
    changeKey: $("#changeKey"),
    googleKeySection: $("#google-key-section"),
    googleKeyInput: $("#googleApiKey"),
    googleKeyInputArea: $("#google-key-input-area"),
    googleKeySavedArea: $("#google-key-saved-area"),
    toggleGoogleKey: $("#toggleGoogleKey"),
    changeGoogleKey: $("#changeGoogleKey"),
    btnSaveGoogleKey: $("#btn-save-google-key"),
    notSupported: $("#not-supported"),
    progressText: $("#progress-text"),
    loadingThreadInfo: $("#loading-thread-info"),
    resultThreadInfo: $("#result-thread-info"),
    summaryContent: $("#summary-content"),
    btnRetry: $("#btn-retry"),
    btnSaveKey: $("#btn-save-key"),
    btnSettings: $("#btn-settings"),
    errorText: $("#error-text"),
  };

  // Load saved API keys
  try {
    const stored = await chrome.storage.local.get(["claude_api_key", "google_api_key"]);
    if (stored.claude_api_key) {
      savedApiKey = stored.claude_api_key;
      els.keyInputArea.style.display = "none";
      els.keySavedArea.style.display = "inline-flex";
    }
    if (stored.google_api_key) {
      savedGoogleKey = stored.google_api_key;
    }
  } catch (e) {
    // storage access may fail in restricted contexts
  }

  // Detect current tab
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (tab && tab.url) {
      detectedProvider = detectProvider(tab.url);
      if (detectedProvider) {
        detectedUrl = tab.url;
      }
    }
  } catch (e) {
    // tab query may fail in restricted contexts
  }

  // Show Google key section if on YouTube
  if (detectedProvider === "youtube") {
    els.googleKeySection.style.display = "block";
    if (savedGoogleKey) {
      els.googleKeyInputArea.style.display = "none";
      els.googleKeySavedArea.style.display = "inline-flex";
    }
  }

  // ── Event listeners ────────────────────────────────────────

  els.toggleKey.onclick = function () {
    const isPass = els.keyInput.type === "password";
    els.keyInput.type = isPass ? "text" : "password";
    els.toggleKey.textContent = isPass ? "Hide" : "Show";
  };

  els.changeKey.onclick = function () {
    savedApiKey = null;
    chrome.storage.local.remove("claude_api_key");
    els.keySavedArea.style.display = "none";
    els.keyInputArea.style.display = "block";
    els.keyInput.value = "";
  };

  // ── Google API key events ───────────────────────────────────
  els.toggleGoogleKey.onclick = function () {
    const isPass = els.googleKeyInput.type === "password";
    els.googleKeyInput.type = isPass ? "text" : "password";
    els.toggleGoogleKey.textContent = isPass ? "Hide" : "Show";
  };

  els.changeGoogleKey.onclick = function () {
    savedGoogleKey = null;
    chrome.storage.local.remove("google_api_key");
    els.googleKeySavedArea.style.display = "none";
    els.googleKeyInputArea.style.display = "block";
    els.googleKeyInput.value = "";
  };

  els.googleKeyInput.addEventListener("input", function () {
    els.btnSaveGoogleKey.disabled = els.googleKeyInput.value.trim().length <= 5;
  });

  els.btnSaveGoogleKey.onclick = async function () {
    const key = els.googleKeyInput.value.trim();
    if (key.length <= 5) return;
    await chrome.storage.local.set({ google_api_key: key });
    savedGoogleKey = key;
    els.googleKeyInputArea.style.display = "none";
    els.googleKeySavedArea.style.display = "inline-flex";
    if (detectedUrl && savedApiKey) {
      startSummarize();
    }
  };

  els.googleKeyInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      const key = els.googleKeyInput.value.trim();
      if (key.length > 5) {
        els.btnSaveGoogleKey.click();
      }
    }
  });

  els.btnSettings.onclick = function () {
    const active = document.querySelector(".view.active");
    const onSetup = active && active.id === "view-setup";
    const keyUIVisible = els.keyInputArea.style.display !== "none" || els.keySavedArea.style.display !== "none";
    if (onSetup && keyUIVisible) return;
    if (!onSetup) {
      previousView = active ? active.id.replace("view-", "") : null;
    }
    els.notSupported.style.display = "none";
    if (savedApiKey) {
      els.keyInputArea.style.display = "none";
      els.keySavedArea.style.display = "inline-flex";
    } else {
      els.keySavedArea.style.display = "none";
      els.keyInputArea.style.display = "block";
    }
    // Show Google key section in settings if on YouTube
    if (detectedProvider === "youtube") {
      els.googleKeySection.style.display = "block";
      if (savedGoogleKey) {
        els.googleKeyInputArea.style.display = "none";
        els.googleKeySavedArea.style.display = "inline-flex";
      } else {
        els.googleKeySavedArea.style.display = "none";
        els.googleKeyInputArea.style.display = "block";
      }
    }
    showView("setup");
  };

  els.keyInput.addEventListener("input", function () {
    els.btnSaveKey.disabled = els.keyInput.value.trim().length <= 5;
  });

  els.btnSaveKey.onclick = async function () {
    const key = els.keyInput.value.trim();
    if (key.length <= 5) return;
    await chrome.storage.local.set({ claude_api_key: key });
    savedApiKey = key;
    if (previousView) {
      showView(previousView);
      previousView = null;
    } else if (detectedUrl) {
      startSummarize();
    } else {
      els.keyInputArea.style.display = "none";
      els.keySavedArea.style.display = "inline-flex";
    }
  };

  els.keyInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      const key = els.keyInput.value.trim();
      if (key.length > 5) {
        els.btnSaveKey.click();
      }
    }
  });

  els.btnRetry.onclick = function () {
    if ((savedApiKey || els.keyInput.value.trim().length > 5) && detectedUrl) {
      startSummarize();
    } else {
      showView("setup");
    }
  };

  // ── Listen for background messages ─────────────────────────
  chrome.runtime.onMessage.addListener(function (msg) {
    if (msg.type === "PROGRESS") {
      els.progressText.textContent = msg.text;
    } else if (msg.type === "THREAD_INFO") {
      threadInfo = msg.thread;
      els.loadingThreadInfo.innerHTML = buildThreadCard(threadInfo);
    } else if (msg.type === "DONE") {
      if (threadInfo) {
        els.resultThreadInfo.innerHTML = buildThreadCard(threadInfo);
      }
      els.summaryContent.innerHTML = renderMarkdown(msg.summary);
      showView("result");
    } else if (msg.type === "ERROR") {
      els.errorText.textContent = msg.error;
      showView("error");
    }
  });

  // ── Determine which state to show ──────────────────────────
  if (detectedUrl && detectedProvider && savedApiKey) {
    if (detectedProvider === "reddit") {
      // Reddit: Claude key is all we need → auto-start
      startSummarize();
    } else if (detectedProvider === "youtube" && savedGoogleKey) {
      // YouTube: both keys present → auto-start
      startSummarize();
    }
    // YouTube without Google key: show setup with Google key section visible (already shown above)
  } else if (detectedUrl && detectedProvider) {
    // Have a supported URL but no Claude key → show key input (already default)
  } else {
    // Not a supported page → show instructions
    showUnsupported();
  }
});

// ── Start summarization ──────────────────────────────────────────
async function startSummarize() {
  const apiKey = savedApiKey || els.keyInput.value.trim();
  const url = detectedUrl;

  if (!apiKey || !url || !detectedProvider) return;

  if (!savedApiKey) {
    await chrome.storage.local.set({ claude_api_key: apiKey });
    savedApiKey = apiKey;
  }

  // Build apiKeys bag
  const apiKeys = { claude_api_key: apiKey };
  if (detectedProvider === "youtube") {
    const googleKey = savedGoogleKey || els.googleKeyInput.value.trim();
    if (!googleKey) return;
    if (!savedGoogleKey) {
      await chrome.storage.local.set({ google_api_key: googleKey });
      savedGoogleKey = googleKey;
    }
    apiKeys.google_api_key = googleKey;
  }

  threadInfo = null;
  els.loadingThreadInfo.innerHTML = "";
  els.progressText.textContent = "Fetching comments...";
  showView("loading");

  chrome.runtime.sendMessage({ type: "SUMMARIZE", provider: detectedProvider, url: url, apiKeys: apiKeys });
}
