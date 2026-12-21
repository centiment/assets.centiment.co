/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { core, expect, Panel, PostHogPage, test } from "./fixtures/index.js";

const openWithHeldLibrary = async ({ page, posthog }) => {
    const releaseLibrary = posthog.holdLibrary();

    await PostHogPage.open(page, { waitUntil: "domcontentloaded" });
    await expect.poll(() => posthog.libraryRequests.length).toBe(1);

    return releaseLibrary;
};

test.describe("a broken or slow library", () => {
    test("a library that does not match its hash never runs", async ({ page, posthog }) => {
        const pageErrors = [];
        const failedScript = page.waitForEvent("console", { predicate: (message) => /integrity|hash/i.test(message.text()) });

        page.on("pageerror", (error) => pageErrors.push(error.message));
        posthog.tamperLibrary();
        await PostHogPage.open(page);
        await failedScript;

        expect(await page.evaluate(() => window.posthog)).toBeUndefined();
        expect(posthog.apiRequests).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test("a click while the library loads is not recorded, and one page view follows", async ({ page, posthog }) => {
        const releaseLibrary = await openWithHeldLibrary({ page, posthog });

        await PostHogPage.click(page);
        releaseLibrary();
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.click(page);
        await posthog.waitForClicks(1);

        expect(posthog.getEvents("$pageview")).toHaveLength(1);
    });

    test("a no while the library loads keeps PostHog from starting until a later yes", async ({ page, posthog }) => {
        const releaseLibrary = await openWithHeldLibrary({ page, posthog });

        await PostHogPage.rejectAll(page);
        releaseLibrary();
        await page.waitForFunction(() => window.posthog !== undefined);

        expect(await page.evaluate(() => Boolean(window.posthog.__loaded))).toBe(false);
        expect(posthog.apiRequests).toEqual([]);

        await Panel.save(page, {});
        await posthog.waitForEvents("$pageview", 1);

        expect(posthog.libraryRequests).toHaveLength(1);
    });

    test("a no taken back while the library loads gives one page view", async ({ page, posthog }) => {
        const releaseLibrary = await openWithHeldLibrary({ page, posthog });

        await PostHogPage.rejectAll(page);
        await Panel.save(page, {});

        // The browser merges two requests for one address, so only the tags show a second load.
        await expect(page.locator(`script[src="${core.PostHogConfig.library.src}"]`)).toHaveCount(1);

        releaseLibrary();
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.click(page);
        await posthog.waitForClicks(1);

        expect(posthog.getEvents("$pageview")).toHaveLength(1);
    });
});
