# VacNet++ privacy policy

This policy covers the unofficial VacNet++ browser extension for Chrome/Chromium and Firefox, versions 5.0 and 5.1. Some features depend on the version and your settings.

## Reviewing clips

VacNet++ reads the VACNet pages on www.counter-strike.net to display the player, review controls and themes. It processes clip and match identifiers, video metadata, playback events, choices and verdicts to provide playback tools, review history, repeat detection and statistics. It uses the portal's own submission controls to send verdicts to Valve, including when you enable shortcuts or automatic submission features. Valve handles your account and submitted reviews under its own [privacy policy](https://store.steampowered.com/privacy_agreement/).

To read clip dates and timing, the extension requests video data from replay-video.valve.net using the video URL provided by Valve. Authorization parameters from that URL are excluded from saved review history.

## Local data and deletion

The extension uses local browser storage for preferences, presets, statistics, review history (up to 1,000 tasks), plugins and their settings, and cached update information. Records remain until replaced, cleared or removed with the extension. You can clear history in the extension or uninstall it to remove its local storage. Delete exported backup files separately. Removing local data does not withdraw reviews already sent to Valve.

## Update checks and optional plugins

VacNet++ requests public release information from api.github.com when you open the review page and caches successful checks for six hours. Versions with a plugin catalog can also request catalogs and plugin packages from the public GitHub catalog at raw.githubusercontent.com (`pensiya5/VacNet-plus-plus-plugins`) or a user-configured local catalog for installation and updates. Package requests identify the requested plugin. These services receive normal network information such as your IP address and the requested path. See the [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

Only install plugins you trust. Depending on the permissions you grant, a plugin may read clip information, playback events, settings, statistics, history, verdicts or video frames, control playback, change or submit a verdict, or send data to a service running on your device through the loopback interface. Local services may process data independently. Disable or remove a plugin to stop its future activity.

## Data use and contact

VacNet++ does not sell user data, use it for advertising or send review history to a developer analytics service. The extension uses data to provide the review features described here.

For questions, [open an issue in the project repository](https://github.com/pensiya5/VacNet-plus-plus/issues). Issues are public. Do not post private clip links, account details, tokens or backups.
