/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { ContactDetails, ContactQuery, expect, LeadPath, LeadToken, NoRegionCookie, Panel, PostHogPage, ScriptUrl, SlowTimeout, test, TypedEmail } from "./fixtures/index.js";
import { ScriptSource as ConsentSource } from "../../consent/test/fixtures/source.js";

const UnrecordedRegions = ["US-CA", "US-FL", "US-MA", "US-PA", "US", "XX"];
const RecordingLine = "recordingAllowed: Consent.isRecordingAllowed(state.consent, visitor.region),";

const openRecorded = async ({ page, posthog, ...options }) => {
    posthog.switchRecordingOn();
    await PostHogPage.open(page, options);
    await expect.poll(posthog.isRecording, { timeout: SlowTimeout }).toBe(true);
};

const expectCountedButNotRecorded = async ({ page, posthog }) => {
    await posthog.waitForEvents("$pageview", 1);
    await PostHogPage.click(page);
    await posthog.waitForClicks(1);

    expect(await posthog.isRecording()).toBe(false);
    expect(posthog.getEvents("$snapshot")).toEqual([]);
};

test.describe("who is recorded", () => {
    test("nobody while recording is off in PostHog's project", async ({ page, posthog }) => {
        await PostHogPage.open(page);

        await expectCountedButNotRecorded({ page, posthog });
    });

    for (const region of UnrecordedRegions) {
        test(`a visitor in region ${region} is counted and never recorded`, async ({ page, posthog }) => {
            posthog.switchRecordingOn();
            await PostHogPage.open(page, { region });

            await expectCountedButNotRecorded({ page, posthog });
        });
    }

    test("a visitor with no region who accepts all is counted and never recorded", async ({ page, posthog }) => {
        posthog.switchRecordingOn();
        await PostHogPage.open(page, { region: NoRegionCookie });
        await PostHogPage.acceptAll(page);

        await expectCountedButNotRecorded({ page, posthog });
    });

    test("a visitor in Germany is recorded once they accept", async ({ page, posthog }) => {
        posthog.switchRecordingOn();
        await PostHogPage.open(page, { region: "DE" });
        await PostHogPage.acceptAll(page);
        await expect.poll(posthog.isRecording, { timeout: SlowTimeout }).toBe(true);
        await PostHogPage.click(page);

        await expect.poll(() => posthog.getRecordedPages(), { timeout: SlowTimeout }).not.toEqual([]);
    });

    test("nobody while the browser still runs an older consent script, which has no answer about recording", async ({ page, posthog }) => {
        expect(ConsentSource).toContain(RecordingLine);

        await page.route(ScriptUrl, (route) => route.fulfill({ contentType: "application/javascript", body: ConsentSource.replace(RecordingLine, "") }));
        posthog.switchRecordingOn();
        await PostHogPage.open(page);

        await expectCountedButNotRecorded({ page, posthog });
    });

    test("a second page never starts the recorder in an unrecorded region and starts it once in a recorded one", async ({ page, posthog }) => {
        posthog.switchRecordingOn();
        await posthog.countRecorderStarts();
        await PostHogPage.open(page, { region: "US-CA" });
        await posthog.waitForEvents("$pageview", 1);
        await PostHogPage.open(page, { region: "US-CA" });
        await posthog.waitForEvents("$pageview", 2);

        expect(await posthog.getRecorderStarts()).toBe(0);

        await PostHogPage.open(page, { region: "US-NY" });
        await expect.poll(posthog.isRecording).toBe(true);

        expect(await posthog.getRecorderStarts()).toBe(1);
    });

    test("a yes after a no on the same page is recorded again in a recorded region, and never in an unrecorded one", async ({ page, posthog }) => {
        await openRecorded({ page, posthog });
        await PostHogPage.rejectAll(page);
        await expect.poll(posthog.isRecording).toBe(false);
        await Panel.save(page, {});
        await expect.poll(posthog.isRecording).toBe(true);

        await PostHogPage.open(page, { region: "US-CA" });
        await posthog.waitForEvents("$pageview", 2);
        await PostHogPage.rejectAll(page);
        await Panel.save(page, {});
        await PostHogPage.click(page);
        await posthog.waitForClicks(1);

        expect(await posthog.isRecording()).toBe(false);
    });

    test("what happens between a no and a later yes is in no replay", async ({ page, posthog }) => {
        await openRecorded({ page, posthog });
        await PostHogPage.click(page);
        await PostHogPage.rejectAll(page);
        await page.evaluate(() => console.warn("Said while Analytics was off"));
        await PostHogPage.click(page);
        await Panel.save(page, {});
        await expect.poll(posthog.isRecording).toBe(true);
        await page.evaluate(() => console.warn("Said after the later yes"));
        await PostHogPage.click(page);

        await expect.poll(() => posthog.getNamesContaining("Said after the later yes"), { timeout: SlowTimeout }).toContain("$snapshot");
        expect(posthog.getNamesContaining("Said while Analytics was off")).toEqual([]);
    });

    test("Analytics turned off stops the replay and sends none of what it still held", async ({ page, posthog }) => {
        await openRecorded({ page, posthog });
        await PostHogPage.click(page);
        await expect.poll(() => posthog.getEvents("$snapshot").length, { timeout: SlowTimeout }).toBeGreaterThan(0);
        await Panel.save(page, { analytics: false });

        const turnedOffAt = await page.evaluate(() => Date.now());

        await expect.poll(posthog.isRecording).toBe(false);
        await PostHogPage.click(page);
        await PostHogPage.hide(page);
        await PostHogPage.open(page, { region: "US-CA" });
        await Panel.save(page, {});
        await posthog.waitForEvents("$pageview", 2);

        expect(posthog.getEvents("$snapshot").filter(({ timestamp }) => Date.parse(timestamp) >= turnedOffAt)).toEqual([]);
    });
});

test.describe("what a replay holds", () => {
    test("the page under its cut address, with no contact detail", async ({ page, posthog }) => {
        await openRecorded({ page, posthog, query: ContactQuery, hash: "#pricing" });
        await PostHogPage.click(page);

        await expect.poll(() => new Set(posthog.getRecordedPages()), { timeout: SlowTimeout }).toEqual(new Set([PostHogPage.getAddress(page)]));
        expect(posthog.getUncutAddresses()).toEqual([]);
        ContactDetails.forEach((detail) => expect(posthog.getNamesContaining(detail), detail).toEqual([]));
    });

    test("what a visitor types only as stars, and text marked ph-no-capture not at all", async ({ page, posthog }) => {
        await openRecorded({ page, posthog });
        await page.getByLabel("Email").fill(TypedEmail);

        await expect.poll(() => posthog.getNamesContaining("*".repeat(TypedEmail.length)), { timeout: SlowTimeout }).toContain("$snapshot");
        expect(posthog.getNamesContaining(TypedEmail)).toEqual([]);
        expect(posthog.getNamesContaining("Hidden words")).toEqual([]);
    });

    test("the page's own load time under its cut address", async ({ page, posthog }) => {
        await openRecorded({ page, posthog, query: ContactQuery, hash: "#pricing" });
        await PostHogPage.click(page);

        const getNavigation = () => posthog.getRecordedRequests().find(({ initiatorType }) => initiatorType === "navigation");

        await expect.poll(getNavigation, { timeout: SlowTimeout }).toMatchObject({ name: PostHogPage.getAddress(page) });
        expect(posthog.getUncutAddresses()).toEqual([]);
    });

    test("a request to our API with its token blanked, its address cut and no body", async ({ page, posthog }) => {
        await openRecorded({ page, posthog });
        await PostHogPage.sendLead(page);
        await PostHogPage.click(page);

        const getLead = () => posthog.getRecordedRequests().find(({ name, requestHeaders }) => requestHeaders && name.endsWith(LeadPath));

        await expect.poll(getLead, { timeout: SlowTimeout }).toMatchObject({ method: "POST", requestHeaders: { "c-source": "engage", "c-token": "redacted" } });

        const lead = getLead();

        expect([lead.requestBody, lead.responseBody]).toEqual([undefined, undefined]);
        [LeadToken, TypedEmail].forEach((secret) => expect(posthog.getNamesContaining(secret), secret).toEqual([]));
        expect(posthog.getUncutAddresses()).toEqual([]);
    });

    test("a console message with its addresses cut", async ({ page, posthog }) => {
        await openRecorded({ page, posthog, query: ContactQuery, hash: "#pricing" });
        await page.evaluate(() => console.warn("PostHog console probe", location.href));
        await PostHogPage.click(page);

        await expect.poll(() => posthog.getNamesContaining("PostHog console probe"), { timeout: SlowTimeout }).toContain("$snapshot");
        expect(posthog.getUncutAddresses()).toEqual([]);
        ContactDetails.forEach((detail) => expect(posthog.getNamesContaining(detail), detail).toEqual([]));
    });
});
