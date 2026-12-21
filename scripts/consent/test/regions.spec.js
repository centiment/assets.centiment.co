/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import {
    Banner,
    Consent,
    EuPage,
    expect,
    NoRegionCookie,
    Page,
    Panel,
    RegionCookieName,
    ScriptUrl,
    SurveyHost,
    test,
    UsPage,
} from "./fixtures/index.js";
import { NoRegionValues, UnplacedRegions } from "./fixtures/region-lists.js";
import { ScriptSource } from "./fixtures/source.js";

// The Node tests check every code in each list; these show that a page follows each list.

test.describe("rules by region", () => {
    test("an EU country, the UK, an EU outermost region and Quebec get the opt-in rules and the banner", async ({ page }) => {
        for (const region of ["DE", "GB", "RE", "CA-QC"]) {
            await page.goto(Page.getUrl({ region }));

            expect((await Consent.get(page)).rules, region).toBe("opt-in");
            await expect(Banner.get(page), region).toBeVisible();
        }
    });

    test("a US state, a country elsewhere and a visitor Cloudflare cannot place get the opt-out rules and no banner", async ({ page }) => {
        for (const region of ["US-NY", "BR", "XX"]) {
            await page.goto(Page.getUrl({ region }));

            expect((await Consent.get(page)).rules, region).toBe("opt-out");
            await expect(Banner.get(page), region).toHaveCount(0);
        }
    });

    test("a page with no region cookie, or with a value that is not a region code, gets the opt-in rules and the banner", async ({ page }) => {
        for (const region of [NoRegionCookie, ...NoRegionValues]) {
            await page.goto(Page.getUrl({ region }));

            expect(await Consent.get(page), region).toMatchObject({ rules: "opt-in", region: null, decided: false });
            await expect(Banner.get(page), region).toBeVisible();
        }
    });

    test("the region cookie is read in any case and without a trailing -", async ({ page }) => {
        for (const [region, code, rules] of [["us-ny", "US-NY", "opt-out"], ["fr-", "FR", "opt-in"]]) {
            await page.goto(Page.getUrl({ region }));

            expect(await Consent.get(page), region).toMatchObject({ region: code, rules });
        }
    });

    test("the script reads the region cookie that Cloudflare sets on its own response, on its first run", async ({ page }) => {
        await page.route(`${ScriptUrl}*`, (route) => route.fulfill({
            headers: { "Content-Type": "application/javascript", "Set-Cookie": `${RegionCookieName}=US-NY;Domain=centiment.co;Path=/;Max-Age=3600;Secure;SameSite=Lax` },
            body: ScriptSource,
        }));
        await page.goto(Page.getUrl({ region: NoRegionCookie }));

        expect(await Consent.get(page)).toMatchObject({ rules: "opt-out", region: "US-NY" });
        await expect(Banner.get(page)).toHaveCount(0);
    });

    test("a page outside centiment.co cannot read the region cookie, so it gets the opt-in rules and the banner", async ({ page }) => {
        await page.goto(Page.getUrl({ region: "US-NY", host: SurveyHost }));

        expect(await Consent.get(page)).toMatchObject({ rules: "opt-in", region: null });
        await expect(Banner.get(page)).toBeVisible();
    });

    test("Cloudflare's unknowns, an empty value and a bare - are reported as XX, with no banner", async ({ page }) => {
        for (const region of UnplacedRegions) {
            await page.goto(Page.getUrl({ region }));

            expect(await Consent.get(page), JSON.stringify(region)).toMatchObject({ region: "XX", rules: "opt-out" });
            await expect(Banner.get(page), JSON.stringify(region)).toHaveCount(0);
        }
    });
});

test.describe("recording by region", () => {
    test("the API allows recording outside the four states and where the state is known, until Analytics is turned off", async ({ page }) => {
        for (const region of ["US-CA", "US-FL", "US-MA", "US-PA", "US", "XX"]) {
            await page.goto(Page.getUrl({ region }));

            expect(await Consent.get(page), region).toMatchObject({ analytics: true, recordingAllowed: false });
        }

        await page.goto(UsPage);

        expect(await Consent.get(page)).toMatchObject({ analytics: true, recordingAllowed: true });

        await Panel.save(page, { analytics: false });

        expect(await Consent.get(page)).toMatchObject({ analytics: false, recordingAllowed: false });
    });
});

test.describe("GPC by region", () => {
    test("an opt-out visitor without GPC starts with both on", async ({ page }) => {
        await page.goto(UsPage);

        expect(await Consent.get(page)).toMatchObject({ analytics: true, advertising: true, gpc: false, decided: false });
    });

    test("GPC in a listed state turns advertising off only", async ({ page }) => {
        await Page.withGpc(page);

        for (const region of ["US-CA", "US-MN", "US-TX"]) {
            await page.context().clearCookies();
            await page.goto(Page.getUrl({ region }));

            expect(await Consent.get(page), region).toMatchObject({ analytics: true, advertising: false, gpc: true });
        }
    });

    test("GPC is ignored in an unlisted state, outside the US, in an opt-in region and when Cloudflare cannot place a visitor with nothing stored", async ({ page }) => {
        await Page.withGpc(page);

        for (const region of ["US-NY", "BR", "XX"]) {
            await page.context().clearCookies();
            await page.goto(Page.getUrl({ region }));

            expect(await Consent.get(page), region).toMatchObject({ analytics: true, advertising: true, gpc: false });
        }

        await page.goto(EuPage);

        expect(await Consent.get(page)).toMatchObject({ analytics: false, advertising: false, gpc: false, rules: "opt-in" });
    });
});
