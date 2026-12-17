/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { Banner, Cookies, expect, NoRegionCookie, Page, Panel, ScriptUrl, test as base } from "../../../consent/test/fixtures/index.js";
import { core, ScriptSource } from "./core.js";
import { CountedButton, createStandIn, PostHogHosts } from "./stand-in.js";

export { Banner, Cookies, core, expect, NoRegionCookie, Page, Panel, ScriptUrl };

export const ProjectToken = "phc_testProject1";
export const OtherProjectToken = "phc_testProject2";
export const NothingStored = { cookies: [], localStorage: [], sessionStorage: [] };
export const TypedEmail = "annabel.okafor@acme.com";
export const SlowTimeout = 15_000;
// A campaign name can hold brackets, and what follows them must go too.
export const ContactQuery = "utm_source=newsletter&utm_campaign=Brand%20(US)&email=a@b.co&firstname=Annabel";
export const ContactDetails = ["a@b.co", "a%40b.co", "Annabel"];
export const LeadPath = "/api/leads(new)";
export const LeadToken = "secret-session-token";

const PostHogScriptUrl = "https://assets.centiment.co/scripts/posthog/v1/posthog.js";
const PagePath = "/posthog-page";

const ConsentTag = `<script data-cfasync="false" src="${ScriptUrl}" defer></script>`;
const createPostHogTag = (tokenAttribute) => `<script data-cfasync="false" src="${PostHogScriptUrl}" ${tokenAttribute} defer></script>`;
const PostHogTag = createPostHogTag(`data-token="${ProjectToken}"`);

const Tags = {
    inOrder: [ConsentTag, PostHogTag],
    reversed: [PostHogTag, ConsentTag],
    twice: [ConsentTag, PostHogTag, PostHogTag],
    postHogAlone: [PostHogTag],
    otherProject: [ConsentTag, createPostHogTag(`data-token="${OtherProjectToken}"`)],
    noToken: [ConsentTag, createPostHogTag("")],
    emptyToken: [ConsentTag, createPostHogTag('data-token=""')],
    wrongToken: [ConsentTag, createPostHogTag('data-token="GTM-ABC123"')],
};

const getPageHtml = (tags) => `
    <!doctype html>
    <html lang="en">
        <head>
            <meta charset="utf-8">
            <title>PostHog fixture</title>
            ${Tags[tags].join("\n")}
        </head>
        <body>
            <main>
                <h1>Better respondents, better data</h1>
                <button type="button" data-page-action="count" onclick="this.dataset.count = Number(this.dataset.count || 0) + 1">${CountedButton}</button>
                <button type="button" data-page-action="nothing">Nothing happens</button>
                <a href="https://app.centiment.co/auth/signup?ref=nav#signup" onclick="event.preventDefault()">Sign up free</a>
                <a href="mailto:hello@centiment.co?subject=Hello" onclick="event.preventDefault()">Email us</a>
                <a href="/forms?email=a@b.co#top" onclick="event.preventDefault()">Open the form</a>
                <form action="/forms?email=a@b.co" onsubmit="event.preventDefault()">
                    <label>Email <input type="email" name="email"></label>
                    <p class="ph-no-capture" data-page-action="hidden">Hidden words</p>
                    <label>Plan <select data-ph-capture-value><option value="free">Free</option><option value="research-agent">Research Agent</option></select></label>
                    <button type="submit">Send</button>
                </form>
            </main>
            <footer><a href="#" data-action="cookie-preferences">Your privacy choices</a></footer>
        </body>
    </html>`;

// PostHog drops every event of a browser it takes for a bot, and an automated browser says it is one in three places.
const hideAutomation = () => {
    const userAgent = navigator.userAgent.replace("Headless", "");

    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
    Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => undefined, configurable: true });
    Object.defineProperty(Navigator.prototype, "userAgent", { get: () => userAgent, configurable: true });
};

// Playwright cannot read a Blob that WebKit sends, and PostHog sends one with sendBeacon as the page closes, so there its content goes out by fetch.
const sendBeaconsByFetch = () => {
    window.Blob = class extends Blob {
        constructor(parts, options) {
            super(parts, options);
            this.content = parts[0];
        }
    };

    Navigator.prototype.sendBeacon = (url, { content }) => {
        fetch(url, { method: "POST", body: content, keepalive: true, mode: "no-cors" });

        return true;
    };
};

export const PostHogPage = {
    open: async (page, { region = "US-NY", host = "www.centiment.co", tags = "inOrder", query = "", hash = "", waitUntil = "load" } = {}) => {
        const context = page.context();

        if (region === NoRegionCookie) await context.clearCookies({ name: "ce_consent_region" });
        else await context.addCookies([Cookies.createRegionCookie({ region })]);

        await page.goto(`https://${host}${PagePath}?${new URLSearchParams({ tags })}${query ? `&${query}` : ""}${hash}`, { waitUntil });
    },

    getAddress: (page) => {
        const { origin, pathname } = new URL(page.url());

        return `${origin}${pathname}`;
    },

    getAction: (page, action) => page.locator(`[data-page-action="${action}"]`),

    click: (page) => PostHogPage.getAction(page, "count").click(),

    rageClick: async (target) => {
        await target.evaluate((element) => { element.style.cursor = "pointer"; });

        for (const _click of Array(3)) await target.click();
    },

    sendLead: (page) => page.evaluate(([path, token, email]) => fetch(`${path}?email=${email}`, {
        method: "POST",
        headers: { "content-type": "application/json", "c-source": "engage", "c-token": token },
        body: JSON.stringify({ email }),
    }).then((response) => response.text()), [LeadPath, LeadToken, TypedEmail]),

    hide: (page) => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide"))),

    acceptAll: (page) => Banner.get(page).getByRole("button", { name: "Accept all" }).click(),

    rejectAll: (page) => Panel.save(page, { analytics: false, advertising: false }),
};

export const test = base.extend({
    posthog: [async ({ browserName, context, page, requests }, use) => {
        const standIn = createStandIn(page);

        await context.addInitScript(hideAutomation);
        if (browserName === "webkit") await context.addInitScript(sendBeaconsByFetch);
        await context.route((url) => url.pathname === PagePath, (route) => {
            const tags = new URL(route.request().url()).searchParams.get("tags");

            return route.fulfill({ contentType: "text/html; charset=utf-8", body: getPageHtml(tags) });
        });
        await context.route(PostHogScriptUrl, (route) => route.fulfill({ contentType: "application/javascript", body: ScriptSource }));
        await context.route((url) => PostHogHosts.includes(url.hostname), standIn.answer);
        await use(standIn);

        standIn.verify();
    }, { auto: true }],
});
