# Hornwall privacy policy

Last updated: 2026-12-31

Hornwall is built to protect your privacy, so it collects as little as possible.

## What Hornwall does not do

- It does not collect, store, or transmit your browsing history.
- It does not track you, and it has no identifier for you.
- It has no account system and no login.
- It does not sell data or use it for advertising.

## Error reports and logs

Hornwall sends errors and a few basic events, so problems can be fixed and the product can be improved. This is on by default. To turn it off, open Settings, then Additional settings, and turn off "Send reports and logs". Hornwall sends nothing before it has shown you a page about this.

An error report contains:

- The error message and the place in Hornwall's code. Links, site names, and email addresses are removed from the message first.
- The Hornwall version, and your browser and operating system version.
- For YouTube, a short code such as "video not available" and the blocking level in use. It does not contain the video.

A log contains the name of one event, the Hornwall version, and your browser and operating system version. The events are:

- Hornwall was installed or updated, and the version before the update.
- A blocked page was shown, or "Proceed anyway" was clicked. The site is not included.
- YouTube showed an ad.
- Once a day: if blocking and the YouTube option are on, which built-in lists are on, and the number of custom lists and allowed sites. The lists and sites themselves are not included.

Reports and logs do not contain the sites you visit, the content of your lists, your name, or an identifier for you. Hornwall sends each problem at most once a day, at most 10 reports a day, and at most 50 logs a day.

Reports and logs go to Sentry (Functional Software, Inc.), a service in the United States that stores them for us. As with any internet request, Sentry receives your IP address when they arrive. We have set Sentry not to store it.

## What Hornwall stores, and where

This data stays in your browser:

- Your settings (allowlist, blocked sites, schedule, filter toggles, theme, and custom or user rules) are stored with Chrome's extension storage. If you have Chrome Sync enabled, Chrome, not Hornwall, syncs these settings across your devices.
- Block counts and a short in-memory list of recently blocked requests are kept locally so the popup and dashboard can show statistics. The recent-request list is not persisted and is cleared when the browser restarts.

## Network access

Hornwall makes network requests only to:

- Download the public filter lists it uses to block ads and trackers (for example EasyList and EasyPrivacy), and any custom filter-list URLs you add yourself.
- Send error reports and logs to Sentry, unless you turn this off.

It does not contact any other server.

## Permissions

Hornwall requests broad host access so it can block and hide content on the sites you visit. This access is used solely for blocking and cosmetic filtering on the page you are viewing. Hornwall never reads or exfiltrates page content.

## Contact

Questions or concerns: open an issue at https://github.com/sadiq2697/hornwall/issues
