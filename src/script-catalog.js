const SCRIPT_CATALOG = {
  project: {
    name: "RedditNSFW",
    repo: "final221/RedditNSFW",
    runtime: "Tampermonkey on www.reddit.com and sh.reddit.com",
    maintainedEntries: "src/userscripts/",
    intakeReferences: ["Image failure.txt", "Video Failure.txt"]
  },
  scripts: {
    imageRecreation: {
      name: "Reddit Image Recreation",
      file: "src/userscripts/reddit-image-recreation.user.js",
      sourceNote: "Originally imported from `image recreation.txt`. Use the [maintained userscript](../src/userscripts/reddit-image-recreation.user.js) for installation and edits.",
      role: "Tries Reddit's native reveal first and recovers missing media inside the post.",
      strategy: "Preserve native playback, check for a usable picture and recover eligible failures silently. See [media handling](ARCHITECTURE.md#media-handling) and [settings](TUNING.md#image-recreation-script-knobs).",
      hosts: ["https://www.reddit.com/*", "https://sh.reddit.com/*"],
      debug: [
        "[Read a summary and expand the full session](DEBUGGING.md#combined-export)",
        "[Diagnose a black embed](DEBUGGING.md#black-embeds-and-gifs)",
        "[Check silent retries](DEBUGGING.md#recovery-failures)"
      ],
      knobs: [
        "fallbackDelayMs", "preloadNativeImages", "hideDecorativeBackgrounds",
        "nativeImagePreloadMarginPx", "fallbackViewportMarginPx", "preferNativeReveal",
        "useClickFallback", "videoRecoveryTimeoutMs", "imagePreloadTimeoutMs", "metadataTimeoutMs",
        "useSizedImagePreviews", "debugSlowScanMs", "debugFrameGapMs",
        "debugTimerLagMs", "debugConsole"
      ]
    }
  }
};

module.exports = {
  SCRIPT_CATALOG
};
