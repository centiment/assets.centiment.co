/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { ContactQuery, Cookies, expect, NoRegionCookie, NothingStored, OtherProjectToken, Page, PostHogPage, ProjectToken, ScriptUrl, test } from "./fixtures/index.js";

const expectNothingHappened = async ({ page, posthog }) => {
    await Page.settle(page);

    expect(posthog.libraryRequests).toEqual([]);
    expect(posthog.apiRequests).toEqual([]);
    expect(await posthog.getStored()).toEqual(NothingStored);
};

test.describe("a page with Analytics on", () => {
    test("sends one page view with a stored id, a cut address and the campaign", async ({ page, posthog }) => {
        await PostHogPage.open(page, { query: `${ContactQuery}&gclid=abc123`, hash: "#pricing" });

        const [pageview] = await posthog.waitForEvents("$pageview", 1);

        expect(pageview).toMatchObject({ token: ProjectToken, $current_url: PostHogPage.getAddress(page), utm_source: "newsletter", gclid: "<masked>" });
        expect(pageview).not.toHaveProperty("$initial_person_info");
        expect(posthog.getEvents("$pageview")[0]).not.toHaveProperty("$set_once");
        await expect.poll(posthog.getStored).toEqual({
            cookies: [`ph_opt_in_out_${ProjectToken}`, `ph_${ProjectToken}_posthog`, `ph_${ProjectToken}_posthog_cpm`],
            localStorage: [`ph_${ProjectToken}_posthog`],
            sessionStorage: [`ph_${ProjectToken}_posthog`, `ph_${ProjectToken}_session_registered_properties`, `ph_${ProjectToken}_window_id`],
        });
        expect(posthog.getUncutAddresses()).toEqual([]);
    });

    test("sends its events to the project its tag names", async ({ page, posthog }) => {
        await PostHogPage.open(page, { tags: "otherProject" });

        const [pageview] = await posthog.waitForEvents("$pageview", 1);

        expect(pageview.token).toBe(OtherProjectToken);
    });

    for (const [name, tags] of [["no token", "noToken"], ["an empty token", "emptyToken"], ["a token of another tool", "wrongToken"]]) {
        test(`with ${name} on the tag, loads and stores nothing and says why in the console`, async ({ page, posthog }) => {
            const warnings = [];

            page.on("console", (message) => {
                if (message.type() === "warning") warnings.push(message.text());
            });
            await PostHogPage.open(page, { tags });

            await expectNothingHappened({ page, posthog });
            expect(warnings.filter((text) => text.startsWith("Centiment PostHog: "))).toEqual([expect.stringContaining("data-token")]);
        });
    }

    for (const [name, tags] of [["reversed", "reversed"], ["twice", "twice"]]) {
        test(`with the tags ${name}, sends one page view and loads the library once`, async ({ page, posthog }) => {
            await PostHogPage.open(page, { tags });
            await posthog.waitForEvents("$pageview", 1);
            await PostHogPage.click(page);
            await posthog.waitForClicks(1);

            expect(posthog.getEvents("$pageview")).toHaveLength(1);
            expect(posthog.libraryRequests).toHaveLength(1);
        });
    }

    test("never sends an event outside the allowed list", async ({ page, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await page.evaluate(() => ["$probe", "$dead_swipe", "billing_toggle"].forEach((name) => window.posthog.capture(name)));
        await posthog.waitForEvents("$dead_swipe", 1);
        await posthog.waitForEvents("billing_toggle", 1);

        expect(posthog.getEvents("$probe")).toEqual([]);
    });

    test("never makes a person profile, even where the page identifies the visitor", async ({ page, posthog }) => {
        await PostHogPage.open(page);

        const [pageview] = await posthog.waitForEvents("$pageview", 1);

        await page.evaluate(() => {
            window.posthog.identify("visitor-1");
            window.posthog.capture("billing_toggle");
        });

        const [event] = await posthog.waitForEvents("billing_toggle", 1);

        expect(event).toMatchObject({ $process_person_profile: false, distinct_id: pageview.distinct_id });
    });

    test("never fetches surveys that PostHog's project has on", async ({ page, posthog }) => {
        posthog.switchSurveysOn();
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.click(page);
        await posthog.waitForClicks(1);

        expect(posthog.apiRequests.filter((address) => address.includes("/surveys"))).toEqual([]);
    });

    test("cuts a search engine's referrer and keeps its search words", async ({ page, posthog }) => {
        await page.addInitScript(() => Object.defineProperty(Document.prototype, "referrer", { get: () => "https://www.bing.com/search?q=centiment" }));
        await PostHogPage.open(page);

        const [pageview] = await posthog.waitForEvents("$pageview", 1);

        expect(pageview).toMatchObject({ $referrer: "https://www.bing.com/search", $referring_domain: "www.bing.com", ph_keyword: "centiment" });
    });

    test("counts the visit when Global Privacy Control turns only advertising off", async ({ page, posthog }) => {
        await Page.withGpc(page);
        await PostHogPage.open(page, { region: "US-CA" });
        await posthog.waitForEvents("$pageview", 1);

        expect(await page.evaluate(() => window.centimentConsent.get())).toMatchObject({ analytics: true, advertising: false, gpc: true });
    });

    test("counts the visit and throws nothing where the browser blocks storage", async ({ page, posthog }) => {
        const pageErrors = [];

        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.addInitScript(() => ["localStorage", "sessionStorage"].forEach((name) => Object.defineProperty(window, name, {
            get: () => {
                throw new DOMException("Storage is blocked", "SecurityError");
            },
        })));
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.rejectAll(page);
        await expect.poll(() => page.evaluate(() => window.centimentConsent.get().analytics)).toBe(false);

        expect(pageErrors).toEqual([]);
    });
});

test.describe("a page with Analytics off", () => {
    for (const region of ["DE", "CA-QC", NoRegionCookie]) {
        test(`an unanswered banner in region ${region} loads and stores nothing`, async ({ page, posthog }) => {
            await PostHogPage.open(page, { region });

            await expectNothingHappened({ page, posthog });
        });
    }

    for (const [name, choice] of [
        ["a stored Reject all", { analytics: false, advertising: false }],
        ["a stored choice of advertising alone", { analytics: false, advertising: true }],
    ]) {
        test(`${name} loads and stores nothing`, async ({ page, context, posthog }) => {
            await context.addCookies([Cookies.createChoiceCookie({ ...choice, region: "US-NY" })]);
            await PostHogPage.open(page);

            await expectNothingHappened({ page, posthog });
        });
    }

    test("a page without the consent script loads and stores nothing", async ({ page, posthog }) => {
        await PostHogPage.open(page, { tags: "postHogAlone" });

        await expectNothingHappened({ page, posthog });
    });

    test("a page whose consent script fails to download loads and stores nothing", async ({ page, posthog }) => {
        await page.route(ScriptUrl, (route) => route.abort());
        await PostHogPage.open(page);

        await expectNothingHappened({ page, posthog });
    });
});
