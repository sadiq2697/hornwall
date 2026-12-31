<p align="center">
  <img src="branding/logo.png" alt="Hornwall" width="460">
</p>

<p align="center">
  <b>Block ads, trackers, and distractions.</b><br>
  A fast, private ad blocker for Chrome. No account. No tracking.
</p>

<p align="center">
  <a href="https://github.com/sadiq2697/hornwall/releases"><img alt="Release" src="https://img.shields.io/github/v/release/sadiq2697/hornwall"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/sadiq2697/hornwall"></a>
</p>

---

## About

Hornwall is an open-source ad blocker for Chrome, built on Manifest V3. It blocks ads and trackers inside the browser. It has no account. It sends errors and a few basic events to help improve it. These never include the sites you visit, and you can turn this off. See the [privacy policy](PRIVACY.md). You can use it, read the code, and change your own copy.

## Features

- Blocks ads and trackers at the network level (EasyList and EasyPrivacy).
- Removes video ads on YouTube.
- Stops clicked ad links, popups, and popunders.
- Hides leftover ad elements and handles cookie banners.
- Element picker: click anything on a page to hide it.
- Per-site on and off, a site blocklist with a schedule, custom filter lists, and block stats.
- Settings sync through your Chrome account, not through a Hornwall server.

## Install

1. Open the [latest release](https://github.com/sadiq2697/hornwall/releases/latest) and download the file `hornwall-<version>.zip`.
2. Unzip it, and keep the folder in a place where it can stay.
3. Open `chrome://extensions` and turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the Hornwall folder.
5. Pin the Hornwall icon to your toolbar.

Hornwall starts blocking right away. To update, download the new zip and replace the files in the same folder. Hornwall reloads itself in about 10 minutes, or click the reload icon on the Hornwall card.

### Automatic updates on a Mac

This needs git. It puts a copy in `~/Hornwall` and pulls new versions from `main` every 15 minutes.

```sh
curl -fsSL https://raw.githubusercontent.com/sadiq2697/hornwall/main/tools/auto-update.sh | sh -s install
```

Then load the folder `~/Hornwall` in `chrome://extensions`. To stop, run `sh ~/Hornwall/tools/auto-update.sh uninstall`.

## Contributing

Hornwall is open source, and contributions are welcome.

- **Bug reports and ideas:** open an [issue](https://github.com/sadiq2697/hornwall/issues).
- **Code changes:** fork the repo, make your change, and open a pull request against `develop`.
- **Review:** automatic tests run on each pull request. A maintainer then reviews it. Changes that pass the tests and fit the project are merged.

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you start. Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems as described in [SECURITY.md](SECURITY.md).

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
