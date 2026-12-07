/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { test as base, expect } from "@playwright/test";
import { Cookies } from "./helpers.js";
import { FixtureHosts, getFixturePage, getHeldScript, NoRegionCookie, RegionCookieName, ScriptUrl, TagManagerHost, TagManagerStub } from "./site.js";
import { getScriptSource } from "./source.js";

export { expect };

const HeldDelayMs = 150;

// Cloudflare sets the region cookie on consent.js's own response. A response Playwright fulfills can leave WebKit reading the value from
// before it on a later page in the same tab, so the fixture sets or clears the cookie as the page loads; regions.spec.js covers the response itself.
const setRegionCookie = ({ context, region }) =>
    region === NoRegionCookie ? context.clearCookies({ name: RegionCookieName }) : context.addCookies([Cookies.createRegionCookie({ region })]);

const getFixtureResponse = async ({ context, url }) => {
    if (url.href.startsWith(ScriptUrl)) return { contentType: "application/javascript", body: getScriptSource(url.searchParams.get("preconsent")) };
    if (url.pathname === "/page") {
        await setRegionCookie({ context, region: url.searchParams.get("region") });

        return { contentType: "text/html; charset=utf-8", body: getFixturePage(url.searchParams) };
    }
    if (url.pathname.startsWith("/held/")) {
        await new Promise((resolve) => setTimeout(resolve, HeldDelayMs));

        return { contentType: "application/javascript", body: getHeldScript(url.pathname.slice("/held/".length).replace(/\.js$/, "")) };
    }

    return { status: 404, contentType: "text/plain", body: "Not found" };
};

export const test = base.extend({
    requests: [async ({ context }, use) => {
        const log = [];

        await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());

            log.push(url);

            if (FixtureHosts.includes(url.hostname)) return route.fulfill(await getFixtureResponse({ context, url }));
            if (url.hostname === TagManagerHost) {
                return route.fulfill({ contentType: "application/javascript", body: TagManagerStub });
            }

            return route.abort();
        });

        await use(log);
    }, { auto: true }],
});
