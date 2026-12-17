/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { Cookies, expect, NothingStored, OtherProjectToken, Page, Panel, PostHogPage, ProjectToken, test } from "./fixtures/index.js";

const IdPattern = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/g;

const listIds = (properties) => JSON.stringify(properties).match(IdPattern) ?? [];

const isAnalyticsOn = (page) => page.evaluate(() => window.centimentConsent.get().analytics);

test.describe("a choice on the page", () => {
    test("Accept all in the banner starts PostHog, and a later yes keeps the id and sends no second page view", async ({ page, posthog }) => {
        await PostHogPage.open(page, { region: "DE" });
        await PostHogPage.acceptAll(page);
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.click(page);

        const [first] = await posthog.waitForClicks(1);

        await Panel.save(page, { advertising: false });
        await PostHogPage.click(page);

        const [, second] = await posthog.waitForClicks(2);

        expect(second.distinct_id).toBe(first.distinct_id);
        expect(posthog.getEvents("$pageview")).toHaveLength(1);
        expect(posthog.libraryRequests).toHaveLength(1);
    });

    for (const [name, choice] of [
        ["Analytics turned off", { analytics: false }],
        ["both turned off", { analytics: false, advertising: false }],
    ]) {
        test(`${name} removes every PostHog key and sends nothing more`, async ({ page, posthog }) => {
            await PostHogPage.open(page);
            await posthog.waitForEvents("$pageview", 1);
            await Panel.save(page, choice);

            await expect.poll(posthog.getStored).toEqual(NothingStored);

            await PostHogPage.click(page);
            await PostHogPage.hide(page);
            await page.evaluate(() => window.posthog.register({ probe: true }));
            await Page.settle(page);

            expect(await posthog.getStored()).toEqual(NothingStored);

            await Panel.save(page, {});
            await PostHogPage.click(page);
            await posthog.waitForClicks(1);

            expect(posthog.getEvents("$pageleave")).toEqual([]);
        });
    }

    test("Analytics turned off removes a replay parked in session storage", async ({ page, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await page.evaluate((key) => sessionStorage.setItem(key, "{}"), `ph_replay_pending_buffer_${JSON.stringify([ProjectToken, ProjectToken])}`);
        await Panel.save(page, { analytics: false });

        await expect.poll(posthog.getStored).toEqual(NothingStored);
    });

    test("a yes after a no starts over with new ids and sends no second page view", async ({ page, posthog }) => {
        await PostHogPage.open(page);

        const [before] = await posthog.waitForEvents("$pageview", 1);

        await PostHogPage.rejectAll(page);
        await Panel.save(page, {});
        await PostHogPage.click(page);

        const [after] = await posthog.waitForClicks(1);

        for (const id of ["distinct_id", "$device_id", "$session_id"]) expect(after[id], id).toEqual(expect.any(String));

        expect(posthog.getEvents("$pageview")).toHaveLength(1);

        await PostHogPage.hide(page);

        const [pageleave] = await posthog.waitForEvents("$pageleave", 1);
        const idsBefore = listIds(before);

        expect(idsBefore).toContain(before.$pageview_id);
        expect([...listIds(after), ...listIds(pageleave)].filter((id) => idsBefore.includes(id))).toEqual([]);
        expect(Object.keys(pageleave).filter((key) => key.startsWith("$prev_pageview_"))).toEqual([]);
    });

    test("a stored no, then a yes, sends one page view with a stored id", async ({ page, context, posthog }) => {
        await context.addCookies([Cookies.createChoiceCookie({ analytics: false, advertising: false, region: "US-NY" })]);
        await PostHogPage.open(page);
        await Panel.save(page, {});
        await posthog.waitForEvents("$pageview", 1);

        await expect.poll(async () => (await posthog.getStored()).localStorage).not.toEqual([]);
        expect(posthog.libraryRequests).toHaveLength(1);
    });

    test("a no given in another tab stops PostHog in this one", async ({ page, context, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);

        const otherTab = await context.newPage();

        await PostHogPage.open(otherTab);
        await posthog.waitForEvents("$pageview", 2);
        await PostHogPage.rejectAll(otherTab);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect.poll(() => isAnalyticsOn(page)).toBe(false);

        await expect.poll(posthog.getStored).toEqual(NothingStored);
    });
});

test.describe("a choice on another page", () => {
    test("a stored no removes every PostHog key without loading the library", async ({ page, context, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await expect.poll(async () => (await posthog.getStored()).localStorage).not.toEqual([]);
        await page.goto("about:blank");
        await context.addCookies([Cookies.createChoiceCookie({ analytics: false, advertising: false, region: "US-NY" })]);
        await PostHogPage.open(page);

        await expect.poll(posthog.getStored).toEqual(NothingStored);
        expect(posthog.libraryRequests).toHaveLength(1);
    });

    test("an unanswered banner after an earlier yes removes every PostHog key and keeps the other analytics cookies", async ({ page, context, posthog }) => {
        await context.addCookies([{ name: "_ga", value: "GA1.1.123.456", domain: ".centiment.co", path: "/" }]);
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await expect.poll(async () => (await posthog.getStored()).localStorage).not.toEqual([]);
        await PostHogPage.open(page, { region: "DE" });

        await expect.poll(posthog.getStored).toEqual(NothingStored);
        expect(await Cookies.getNames(context)).toContain("_ga");
        expect(posthog.libraryRequests).toHaveLength(1);
    });

    for (const [name, options] of [["an unanswered banner", { region: "DE" }], ["a stored no", {}]]) {
        test(`${name} removes what another Centiment site's PostHog project stored`, async ({ page, context, posthog }) => {
            await PostHogPage.open(page, { host: "www.centiment.co" });
            await posthog.waitForEvents("$pageview", 1);
            await PostHogPage.open(page, { host: "try.centiment.co", tags: "otherProject" });
            await posthog.waitForEvents("$pageview", 2);
            await page.goto("about:blank");
            if (!options.region) await context.addCookies([Cookies.createChoiceCookie({ analytics: false, advertising: false, region: "US-NY" })]);
            await PostHogPage.open(page, { host: "www.centiment.co", tags: "otherProject", ...options });

            await expect.poll(posthog.getStored).toEqual(NothingStored);
        });
    }

    test("two sites with a project each give a visitor an id in each", async ({ page, posthog }) => {
        await PostHogPage.open(page, { host: "www.centiment.co" });

        const [first] = await posthog.waitForEvents("$pageview", 1);

        await PostHogPage.open(page, { host: "try.centiment.co", tags: "otherProject" });

        const [, second] = await posthog.waitForEvents("$pageview", 2);

        expect([first.token, second.token]).toEqual([ProjectToken, OtherProjectToken]);
        expect(second.distinct_id).not.toBe(first.distinct_id);
    });

    test("a visitor who goes from www to try keeps one id", async ({ page, posthog }) => {
        await PostHogPage.open(page, { host: "www.centiment.co" });

        const [first] = await posthog.waitForEvents("$pageview", 1);

        await PostHogPage.open(page, { host: "try.centiment.co" });

        const [, second] = await posthog.waitForEvents("$pageview", 2);

        expect(second.$host).toBe("try.centiment.co");
        expect(second.distinct_id).toBe(first.distinct_id);
    });

    test("a no on try removes the id that www stored", async ({ page, posthog }) => {
        await PostHogPage.open(page, { host: "www.centiment.co" });
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.open(page, { host: "try.centiment.co" });
        await posthog.waitForEvents("$pageview", 2);
        await PostHogPage.rejectAll(page);

        await expect.poll(posthog.getStored).toEqual(NothingStored);
    });
});
