<p align="center">
  <img src="public/icons/128.png" alt="VacNet++" width="72" height="72">
</p>

<h1 align="center">VacNet++</h1>

<p align="center"><strong>Watch at your own pace. Check close calls frame by frame.</strong></p>

<p align="center">
  A browser extension for reviewing Counter-Strike 2 clips on VACNet.<br>
  Control playback with your keyboard, save presets and look up past verdicts.
</p>

<p align="center">
  <a href="package.json"><img src="docs/badges/source.svg" alt="Source 5.1.1"></a>
  <a href="#installation"><img src="docs/badges/chromium.svg" alt="Chromium MV3"></a>
  <a href="#installation"><img src="docs/badges/firefox.svg" alt="Firefox MV3"></a>
  <a href="LICENSE"><img src="docs/badges/license.svg" alt="GPL-3.0"></a>
</p>

<p align="center">
  <strong>
  <a href="https://chromewebstore.google.com/detail/bkabmibbnklmofdijibjgeilemfmkpgh">Chrome Web Store</a> ·
  <a href="https://addons.mozilla.org/en-US/firefox/addon/vacnet/">Firefox Add-ons</a> ·
  <a href="https://github.com/pensiya5/VacNet-plus-plus/releases/latest">Download ZIP</a> ·
  <a href="#features">Features</a> ·
  <a href="#installation">Installation</a> ·
  <a href="README.md" lang="ru">Русский</a>
  </strong>
</p>

![A Counter-Strike 2 clip in VacNet++ with the verdict panel and clip details on the right](docs/screenshots/5.0/review.png)

<p align="center"><sub>Original VACNet in dark mode, shown in Russian. The panel lists the verdict options, clip date and segment boundaries.</sub></p>

## Features

| Tool | What VacNet++ does |
| --- | --- |
| 🎬 **Video.js player** | Choose a [playback speed](docs/screenshots/5.0/speed.jpg) of 0.1×, 0.5×, 1×, 2× or 4×. Jump to the event marker, step through frames and zoom in 2×. |
| 🎯 **Review formats** | Answer one question about cheating or review four categories separately — aim assist, wall hacks, auto bunny hop and bot behavior. |
| ⚡ **Presets** | Save up to nine sets of answers and apply them with <kbd>1</kbd>–<kbd>9</kbd>. Enable instant submission separately for each preset. |
| 📚 **Clip history** | Search up to 1,000 recent tasks by clip, video or match ID. Filter by verdict, date and repeat status. |
| 🔁 **Repeat clips** | Check your previous answer. Enable Auto-verdict to fill it in when the same segment comes up again. |
| 📊 **Statistics** | See today’s verdict distribution and active watch time for the session, excluding pauses, seeking and buffering. |
| 🔎 **Metrics** | Open Developer metrics to inspect clip details, player status, the selected answer and the current submission step. |
| 🧩 **Plugins** | Install the review timer or video filters, write your own or import `.js` and `.vacplugin` files in Chromium and Firefox. |
| 🔄 **Updates** | Open Updates at the bottom left to check the latest GitHub release or visit the VacNet++ listing in your browser’s store. |
| 🌙 **Appearance** | Choose from six themes, switch between light and dark modes and toggle background snow. Hide your nickname before recording your screen. |

The buttons below the video open panels on the right. Press <kbd>Esc</kbd> to return to the verdict. [Screenshots](#screenshots) · [Keyboard shortcuts](#keyboard-shortcuts)

### Interface language

VacNet++ uses the first supported language in your browser preferences. It supports English, Russian, Spanish, German, Brazilian Portuguese and Simplified Chinese. If none match, it defaults to English. Refresh the VACNet tab after changing languages.

### Plugins

In Chromium or Firefox, open **Plugins → Store**. Search by name or category, review permissions and click **Install**. Choose from Magnifier, Hold Slow Motion, Auto Slow-Mo Trigger, Mouse Control, Custom Hotkeys, Streamer Mode, Custom Background, Daily goal, Session Insights, Review timer and Video filters.

**Streamer Mode** replaces your nickname in the header with “Reviewer”. Clip details, counts, history and metrics stay visible on recordings. Disabling the plugin restores the previous Hide nickname preference.

**Session Insights** tracks reviews, pace, watch time and outcomes. Its card appears in Developer metrics by default. Move it to Statistics or below the verdict in plugin settings. The most recent answer replaces an earlier one for a recent task. For four-category reviews, any positive answer counts as cheating, all negative answers count as clean and other combinations count as unclear.

**Mouse and magnifier.** Hold the right mouse button over the video and scroll to adjust magnification. You can remap the wheel, Shift + wheel and middle click in Mouse Control. While the lens is open, scrolling only changes magnification.

All 11 built-in plugins (`v1.0.0`) ship inside the extension and work offline. To connect a compatible local catalog, expand **Catalog URL**, paste a local loopback URL (such as `http://127.0.0.1:47815/catalog.json`) and click **Load from link**. The store verifies versions, permissions and SHA-256 checksums for external pure-JS packages.

**Automatic plugin updates.** VacNet++ checks each plugin’s original catalog when the review page opens and every hour while it stays open. The built-in catalog ships with the extension. Linked plugins need access to the same catalog URL. Compatible updates install automatically and preserve settings. New permissions require approval. Locally edited copies stay unchanged.

**Review timer** is in the store’s **Statistics** category. The **Statistics** panel shows active viewing time for the current clip and the number of distinct clips reviewed in the last 60 minutes while the timer was enabled. Pausing and seeking add no time. Retries and bad clip reports do not increase the count.

Install **Plugins → Store → Statistics → Daily goal**. In **Plugins**, set a target of 1–500 clips per day (default 10). The goal card appears below **Your verdict** by default. To move it to **Statistics**, turn off **Show progress below “Your verdict”** in the plugin settings.

Each distinct task with a local verdict counts once per local day. Bad clip reports are excluded. When notifications are enabled, in-page messages mark halfway and completion. A flame marks completion and the streak counts consecutive days. Disabling the plugin hides the card and flame and stops goal notifications. History and settings are preserved. Clearing history resets the streak.

After upgrading from 5.0, review the permissions of each existing plugin and save to run it. Code and data remain local. **Manage → Export** creates a `.vacplugin` package with optional settings. Full database backups also include plugin code and settings (stripping `review.submit` and `media.frame` on restore). Binary assets and private plugin data stay out of exports and backups.

Submitting verdicts and capturing video frames require separate consent. Only enable code you trust. Firefox runs each plugin in a separate QuickJS runtime. The local server must accept `moz-extension://` origins. [Plugin guide](docs/plugins.md)

## Screenshots

### Clip history and statistics

| Search and filters | Daily and session totals |
| :---: | :---: |
| [![Clip history with verdict, repeat and date filters](docs/screenshots/5.0/history.png)](docs/screenshots/5.0/history.png) | [![Watch time, review counts and verdict distribution](docs/screenshots/5.0/stats.png)](docs/screenshots/5.0/stats.png) |

<p align="center"><sub>History covers saved reviews across days. Statistics shows today’s answers and watch time since you opened the page.</sub></p>

<details>
<summary><strong>Player and presets in the Cobalt theme</strong></summary>

![A CS2 clip, three presets and the verdict panel in the Cobalt theme](docs/screenshots/5.0/en-review.jpg)

Captured on a local page with real CS2 footage, sample presets and example task IDs.

</details>

## Installation

You need an account with access to the [VACNet portal](https://www.counter-strike.net/vacnet/clips) to review clips. VacNet++ cannot issue invitations.

- **Chrome and compatible browsers** · [Install from the Chrome Web Store](https://chromewebstore.google.com/detail/bkabmibbnklmofdijibjgeilemfmkpgh)
- **Firefox 142+** · [Install from Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/vacnet/)

Your browser automatically updates extensions installed from a store. New versions may appear on GitHub before they reach the stores.

### Install from a ZIP in Chrome, Edge, Brave and other Chromium browsers

1. Download the file ending in `-chrome.zip` from **Assets** in the [latest release](https://github.com/pensiya5/VacNet-plus-plus/releases/latest).
2. Extract the archive to a folder you can keep in place.
3. Open `chrome://extensions` in Chrome, `edge://extensions` in Edge, `brave://extensions` in Brave or `opera://extensions` in Opera.
4. Enable **Developer mode**, click **Load unpacked** and select the folder containing `manifest.json`.
5. Open or refresh the [clip review page](https://www.counter-strike.net/vacnet/clips).

<details>
<summary><strong>Firefox 142+ · temporary installation</strong></summary>

1. Download the file ending in `-firefox.zip` from the [latest release](https://github.com/pensiya5/VacNet-plus-plus/releases/latest) and extract it.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select the `manifest.json` file.
4. Refresh the [clip review page](https://www.counter-strike.net/vacnet/clips).

You’ll need to load the extension again each time you restart Firefox.

</details>

**Updating from a ZIP.** Save a backup via **Clip history → Download backup**. Extract the new archive into the same folder, replacing the old files. Reload the extension in your browser and refresh the VACNet tab.

## Keyboard shortcuts

Player shortcuts keep working after you click a verdict, the timeline or another button, even with a side panel open. They pause while you type or assign a shortcut. When you use <kbd>Tab</kbd> to focus a button, Space activates it.

| Keys | Action |
| --- | --- |
| <kbd>Space</kbd> or <kbd>K</kbd> | Play or pause |
| <kbd>←</kbd> / <kbd>→</kbd> | Step back or forward by 1/60 of a second when paused, or 5 seconds during playback |
| <kbd>J</kbd> / <kbd>L</kbd> | Skip back or forward 5 seconds |
| <kbd>[</kbd> / <kbd>]</kbd> | Slow down or speed up |
| <kbd>E</kbd> | Jump to the event marker if available |
| <kbd>R</kbd> | Replay from the start |
| <kbd>Z</kbd> | Toggle 2× zoom |
| <kbd>F</kbd> | Toggle fullscreen |
| <kbd>M</kbd> | Mute or unmute |
| <kbd>1</kbd>–<kbd>9</kbd> | Apply a preset |
| <kbd>Enter</kbd> | Confirm the answer when available |
| <kbd>Backspace</kbd> | Select Unclear when available |
| <kbd>Esc</kbd> | Close a menu or panel |

To create a preset, enable **Presets** in the top toolbar and click **+** beside the video. By default, you confirm each answer yourself. **Presets marked with a lightning bolt submit immediately** if the portal allows it.

## Good to know

- **History.** Only the last attempt for each task is stored. An entry counts toward daily statistics, but it does not confirm that the server accepted the verdict.
- **Backups.** **Download clip history** saves history alone. **Download backup** also includes settings, presets and plugins (excluding binary assets and private plugin data). Use **Upload backup** to restore a JSON file. **Merge history** adds missing tasks from either file, keeps local verdicts on conflicts and retains the 1,000 most recent tasks. **Replace** overwrites only the history for a history file. For a full backup it replaces current data, disables instant submission for imported presets and strips sensitive permissions from imported plugins.
- **Shared clips.** When the portal provides a clip link, click **Share** to copy it. The `/vacnet/view` page supports the player, themes and shortcuts. Verdict controls are disabled and viewing a shared clip leaves your history unchanged.
- **Privacy.** VacNet++ uses the `storage` permission to keep settings, presets and history in your browser. Access to `replay-video.valve.net` lets it read WebM metadata including the clip date. Authentication parameters from video URLs are never stored.
- **Update checks.** When you open the review page, VacNet++ checks GitHub for the latest release and caches the result for six hours.

## Development and feedback

### Build from source

With Node.js and npm installed, run both commands from the repository root.

```sh
npm ci
npm run build:all
```

Load the `.output/chrome-mv3/` folder in Chromium or select `.output/firefox-mv3/manifest.json` in Firefox. Run `npm run zip` to create the archives and `SHA256SUMS.txt` in `.output/releases/`.

Use `.output/releases/release-<version>.md` for the GitHub release description. The `npm run zip` command reads `docs/release-<version>.md` and adds any missing store links. If there are no notes yet, it creates a draft with the version and both links.

<details>
<summary><strong>Checks and project structure</strong></summary>

```sh
npx playwright install chromium
npm run check:all
```

This checks types, runs Vitest and Playwright, then builds and verifies both extensions. Browser tests use local Chromium fixtures. They do not verify live verdict delivery or Firefox runtime behavior.

- [Clip review and shared views](entrypoints/live-review.content.tsx) · [Portal pages](entrypoints/portal-pages.content.tsx) · [Background worker](entrypoints/background.ts)
- [Test reports](docs/testing.md) · [WXT 0.21.4 patch for paths containing `++`](scripts/patch-wxt-paths.mjs)

</details>

---

<p align="center">
  <a href="https://github.com/pensiya5/VacNet-plus-plus/issues">Report a bug or suggest a feature</a> ·
  <a href="https://github.com/pensiya5/VacNet-plus-plus/releases">All releases</a> ·
  <a href="LICENSE">GPL-3.0-only</a>
</p>

<p align="center">
  VacNet++ helps you review the clip. You decide the verdict.<br>
  <sub>VacNet++ is an independent project with no affiliation to Valve Corporation. <a href="NOTICE.md">Notices</a></sub><br>
  <sub>Inspired by <a href="https://github.com/MartinDawgor/VacNet-Toolkit-Extension">VacNet-Toolkit-Extension</a> by MartinDawgor.</sub>
</p>
