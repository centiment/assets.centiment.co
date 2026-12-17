# Centiment PostHog

One script that runs PostHog on a Centiment site, only while the visitor's Analytics choice is on. It loads PostHog's library, keeps contact details out of what PostHog gets, and removes PostHog's cookies and stored data when Analytics goes off.

## Install

Put the tag right after the consent script's tag (see `scripts/consent/README.md`), with `defer` on both:

```html
<script data-cfasync="false" src="https://assets.centiment.co/scripts/consent/v1/consent.js" data-gtm="GTM-XXXXXXX" defer></script>
<script data-cfasync="false" src="https://assets.centiment.co/scripts/posthog/v1/posthog.js" data-token="phc_XXXXXXX" defer></script>
```

`data-token` is the token of the PostHog project that gets the site's events, from the project's settings in PostHog. Without it, or with a value that is not such a token, PostHog does not load and the console says why.

Sites can use different projects. A visitor then has a separate id in each, so PostHog cannot follow one visit across them. When Analytics is off, the script removes what any of the projects stored, since the sites share their cookies and the visitor's choice.

Without the consent script on the page, PostHog never loads. Leave out `integrity`, since the file changes in place with each release. Remove any other PostHog snippet, in the page or in Tag Manager, or visits are counted twice.

## Who is measured and who is recorded

The script asks `window.centimentConsent` and has no region rules of its own:

| The consent script says | PostHog |
|---|---|
| `analytics: false` | does not load; what it stored earlier is removed |
| `analytics: true`, `recordingAllowed: false` | counts page views, clicks and the events below, with no session recording |
| `analytics: true`, `recordingAllowed: true` | the same, and records the session when session replay is on in PostHog's project |

Where recording is not allowed is listed in `ConsentConfig.unrecordedRegions` in `scripts/consent/v1/consent.js`. A browser that still holds an older consent script, without `recordingAllowed`, is not recorded.

When the visitor turns Analytics off, PostHog stops on that page and its cookies and stored ids go. A later yes starts over with new ids.

## What PostHog gets

- Only the events in `PostHogConfig.allowedEvents`. A site that sends an event of its own with `window.posthog?.capture(name, properties)` adds the name there first, or it never leaves the page.
- No query and no fragment of any address, since both can carry what a visitor typed into a form. Campaign values such as `utm_source` still arrive as properties of their own.
- Nothing a visitor types. A recording shows typed text as stars and holds no request or response body.

Marks for a page's HTML:

| Mark | Use |
|---|---|
| class `ph-no-capture` | an element that shows a visitor's details, such as a form's summary: no click, dead click or rage click on it is sent, and a recording leaves it out |
| attribute `data-ph-capture-value` | a dropdown whose picked value should arrive with its change event, such as a plan picker; never on a field for personal details |

## Updating PostHog's library

`PostHogConfig.library` holds the version's address and hash. Change the `posthog-js` version in `package.json`, then both lines: `pnpm test` compares them with what the installed package publishes in `dist/integrity.json`.

## Releasing a change

As in `scripts/consent/README.md`, Releasing a change, with this file purged from Cloudflare's cache as well. `pnpm check:live` compares both live files with master. When a change touches both scripts, purge both at the same time.

A purge cannot reach a browser's own copy, so a bad release lasts as long as the file's `cache-control` lets a browser keep it. The zone's Cache Rule "Consent script browser TTL" has to cover `/scripts/posthog/v1/posthog.js` too. Without it the file is served with `max-age=14400`, 4 hours. Before a site loads this script, and after any change to that rule, check that `curl -sI https://assets.centiment.co/scripts/posthog/v1/posthog.js` shows a max-age of 3600 or less.

## Tests

`pnpm test` runs the rules on Node, and `pnpm test:browser` runs the real consent script and this one together in Chromium, Firefox and WebKit, with the installed library and a stand-in for PostHog's servers. `playwright.config.js` sends every browser's traffic to a proxy that does not exist. Keep that line: Chromium sends what a page sends as it closes past Playwright's routes, and without the proxy those events reach the real PostHog project.
