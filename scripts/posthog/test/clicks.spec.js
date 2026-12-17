/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { ContactDetails, ContactQuery, expect, Page, Panel, PostHogPage, SlowTimeout, test, TypedEmail } from "./fixtures/index.js";

test.describe("clicks and fields", () => {
    test("clicks on an external, a mailto and a query-carrying link keep queries and fragments out of every address", async ({ page, posthog }) => {
        await PostHogPage.open(page, { query: ContactQuery, hash: "#pricing" });
        await posthog.waitForEvents("$pageview", 1);

        for (const name of ["Sign up free", "Email us", "Open the form"]) await page.getByRole("link", { name }).click();

        const clicks = await posthog.waitForEvents("$autocapture", 3);

        expect(clicks.map(({ $external_click_url: address }) => address)).toContain("https://app.centiment.co/auth/signup");
        expect(posthog.getNamesContaining("mailto:hello@centiment.co")).toContain("$autocapture");
        expect(posthog.getUncutAddresses()).toEqual([]);
        ContactDetails.forEach((detail) => expect(posthog.getNamesContaining(detail), detail).toEqual([]));
    });

    test("a page view on the way out reports the cut address", async ({ page, posthog }) => {
        await PostHogPage.open(page, { query: ContactQuery, hash: "#pricing" });
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.hide(page);

        const [pageleave] = await posthog.waitForEvents("$pageleave", 1);

        expect(pageleave.$current_url).toBe(PostHogPage.getAddress(page));
        expect(posthog.getUncutAddresses()).toEqual([]);
    });

    test("what a visitor types never reaches PostHog, while clicks, changes and the submit do", async ({ page, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await page.getByLabel("Email").fill(TypedEmail);
        await page.getByRole("button", { name: "Send" }).click();

        await expect.poll(() => new Set(posthog.getEvents("$autocapture").map(({ properties }) => properties.$event_type))).toEqual(new Set(["click", "change", "submit"]));
        expect(posthog.getNamesContaining(TypedEmail)).toEqual([]);
    });

    test("the option picked in a marked dropdown reaches PostHog", async ({ page, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await page.getByLabel("Plan").selectOption("research-agent");

        await expect.poll(() => posthog.getEvents("$autocapture").map(({ properties }) => properties.$input_value)).toContain("research-agent");
    });

    test("text marked ph-no-capture never reaches PostHog, not even by rage clicks", async ({ page, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.rageClick(PostHogPage.getAction(page, "hidden"));
        await PostHogPage.rageClick(page.getByRole("heading"));

        const [rageclick] = await posthog.waitForEvents("$rageclick", 1);

        expect(rageclick.$elements_chain).toMatch(/^h1/);
        expect(posthog.getNamesContaining("Hidden words")).toEqual([]);
    });

    test("a click in the consent panel is neither a click nor a dead click to PostHog", async ({ page, posthog }) => {
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await Page.getFooterLink(page).click();

        const panelHeading = Panel.get(page).getByRole("heading", { name: "Your privacy choices" });

        // PostHog takes a click for a dead one when nothing follows it for 2.5 seconds. The first click on a text moves the cursor, so only a second one counts, and not within a second of the first.
        await panelHeading.click();
        await page.waitForTimeout(1100);
        await panelHeading.click();
        await page.waitForTimeout(3000);
        await Panel.get(page).getByRole("button", { name: "Close" }).click();
        await Page.settle(page);
        await PostHogPage.getAction(page, "nothing").click();

        const [deadClick] = await posthog.waitForEvents("$dead_click", 1);

        expect(deadClick.$elements_chain).toContain("Nothing happens");
        expect(posthog.getNamesContaining("data-centiment-consent")).toEqual([]);
        expect(posthog.getNamesContaining("consent-panel-title")).toEqual([]);
    });
});

test.describe("heatmaps, page speed and script errors", () => {
    test("a click sends heatmap points filed under the cut address", async ({ page, posthog }) => {
        await PostHogPage.open(page, { query: ContactQuery, hash: "#pricing" });
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.click(page);
        await page.evaluate(() => window.dispatchEvent(new Event("beforeunload")));

        const [heatmap] = await posthog.waitForEvents("$$heatmap", 1);

        expect(Object.keys(heatmap.$heatmap_data)).toEqual([PostHogPage.getAddress(page)]);
        expect(posthog.getUncutAddresses()).toEqual([]);
    });

    test("page speed is reported with cut addresses", async ({ page, posthog }) => {
        await PostHogPage.open(page, { query: ContactQuery, hash: "#pricing" });

        const [vitals] = await posthog.waitForEvents("$web_vitals", 1);

        expect(vitals.$current_url).toBe(PostHogPage.getAddress(page));
        expect(vitals.$web_vitals_FCP_value).toEqual(expect.any(Number));
        expect(posthog.getUncutAddresses()).toEqual([]);
        ContactDetails.forEach((detail) => expect(posthog.getNamesContaining(detail), detail).toEqual([]));
    });

    test("an error in a page script is reported with its message and a cut script address", async ({ page, posthog }) => {
        await page.route((url) => url.pathname === "/probe.js", (route) => route.fulfill({ contentType: "text/javascript", body: 'throw new Error("PostHog probe error");' }));
        await PostHogPage.open(page);
        await posthog.waitForEvents("$pageview", 1);
        await page.addScriptTag({ url: "/probe.js?build=7" });

        await expect.poll(() => posthog.getNamesContaining("PostHog probe error"), { timeout: SlowTimeout }).toEqual(["$exception"]);
        expect(posthog.getUncutAddresses()).toEqual([]);
    });
});
