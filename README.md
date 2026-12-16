<p align="center">
  <img src="branding/logo.png" alt="Hornwall" width="460">
</p>

<p align="center">
  <b>Block ads, trackers, and distractions.</b><br>
  A fast, private ad blocker for Chrome. No account. No data collection.
</p>

<p align="center">
  <a href="https://github.com/sadiq2697/hornwall/releases"><img alt="Release" src="https://img.shields.io/github/v/release/sadiq2697/hornwall"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/sadiq2697/hornwall"></a>
</p>

---

## About

Hornwall is an open-source ad blocker for Chrome, built on Manifest V3. It blocks ads and trackers inside the browser. It has no account and no servers, and it sends no data anywhere. You can use it, read the code, and change your own copy.

## Features

- Blocks ads and trackers at the network level (EasyList and EasyPrivacy).
- Removes video ads on YouTube.
- Stops clicked ad links, popups, and popunders.
- Hides leftover ad elements and handles cookie banners.
- Element picker: click anything on a page to hide it.
- Per-site on and off, a site blocklist with a schedule, custom filter lists, and block stats.
- Settings sync through your Chrome account. Nothing goes to any server.

## Install

1. Download the code: on this page, click **Code**, then **Download ZIP**, and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the Hornwall folder.
4. Pin the Hornwall icon to your toolbar.

Hornwall starts blocking right away. To update, download the new code and click the reload icon on the Hornwall card.

## Contributing

Contributions are by invitation only.

- **Bug reports and ideas:** open an [issue](https://github.com/sadiq2697/hornwall/issues). These are welcome.
- **Code changes:** do not open a pull request unless the maintainer asked you to. Pull requests that were not requested are closed without review.
- **To ask to contribute:** open an issue that says what you want to change and why.

Only the maintainer (@sadiq2697) merges changes. Invited contributors follow [CONTRIBUTING.md](CONTRIBUTING.md).

## Project layout

```
manifest.json         MV3 manifest
src/background/       service worker, network rules, counters, schedule
src/content/          element hiding, element picker, page scripts
src/popup/            toolbar popup
src/options/          settings page
src/lib/              shared logic with tests
rules/                filter rules, built from public lists
build/                the list compiler
tests/                unit tests and browser smoke test
```

## License and credits

The Hornwall source code uses the [MIT license](LICENSE). The files in `rules/` come from the community lists [EasyList](https://easylist.to/), EasyPrivacy, and Fanboy's lists, and they keep their own licenses. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
