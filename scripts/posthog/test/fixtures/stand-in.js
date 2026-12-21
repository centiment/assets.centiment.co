/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { expect } from "@playwright/test";
import { core } from "./core.js";

const LibraryPath = /^\/static\/[^/]+\/array\.full\.js$/;
const RemoteConfigPath = /^\/array\/[^/]+\/config$/;
const EventsPath = "/e/";
const RecordingPath = "/s/";

const Library = readFileSync(createRequire(import.meta.url).resolve("posthog-js/dist/array.full.js"));

const CorsHeaders = { "access-control-allow-origin": "*" };
const GzipStart = "\x1f\x8b";

// What PostHog's project settings answer; a test switches recording or surveys on.
const ProjectConfig = {
    hasFeatureFlags: true,
    autocapture_opt_out: false,
    elementsChainAsString: true,
    heatmaps: false,
    captureDeadClicks: false,
    capturePerformance: false,
    autocaptureExceptions: false,
    sessionRecording: false,
};

// The label of the button PostHogPage.click presses, so a test can tell that click from one on the footer link or the panel.
export const CountedButton = "Next slide";

const RecordedPageType = 4;
const RecordedPluginType = 6;
const NetworkPlugin = "rrweb/network@1";

const UncutAddressPattern = /^(?:[a-z][a-z\d+.-]*:\/\/|mailto:|tel:|\/(?!\*))\S*[?#]|(?:https?:\/\/|mailto:)[^\s"'()<>?#]*[?#]/i;
const QuotedValuePattern = /="((?:\\.|[^"\\])*)"/g;

const isPostHogKey = (key) => key.startsWith("ph_") || key.startsWith("__ph_");

const collectStrings = (value) => {
    if (typeof value === "string") return [value];
    if (value === null || typeof value !== "object") return [];

    return Object.entries(value).flatMap(([key, item]) => [key, ...collectStrings(item)]);
};

const readChainValues = (text) => {
    const values = [...text.matchAll(QuotedValuePattern)].map(([, value]) => value);

    return values.length === 0 ? [text] : values;
};

const inflateRecordedField = (_key, value) => {
    if (typeof value !== "string" || !value.startsWith(GzipStart)) return value;

    return JSON.parse(gunzipSync(Buffer.from(value, "latin1")).toString());
};

const readBodyText = (body) => {
    const text = body.toString("latin1", 0, 2) === GzipStart ? gunzipSync(body).toString() : body.toString();

    if (/^\s*[[{]/.test(text)) return text;

    return Buffer.from(decodeURIComponent(text.replace(/^data=/, "")), "base64").toString();
};

const readEvents = (request) => {
    const body = request.postDataBuffer();

    if (!body) return [];

    const payload = JSON.parse(readBodyText(body), inflateRecordedField);

    if (Array.isArray(payload)) return payload;

    return payload.batch ?? [payload];
};

export const PostHogHosts = [new URL(core.PostHogConfig.library.src).hostname, new URL(core.PostHogConfig.initOptions.api_host).hostname];

export const createStandIn = (page) => {
    const events = [];
    const apiRequests = [];
    const libraryRequests = [];
    const violations = [];

    const settings = {
        library: Library,
        libraryReady: Promise.resolve(),
        project: ProjectConfig,
    };

    const answerJson = (route, body) => route.fulfill({ headers: CorsHeaders, contentType: "application/json", body: JSON.stringify(body) });

    const record = (request) => {
        const received = readEvents(request);

        if (received.length === 0) violations.push(`PostHog got a request to ${new URL(request.url()).pathname} with no event the stand-in can read`);

        events.push(...received);
        received
            .filter(({ event }) => !core.PostHogConfig.allowedEvents.includes(event))
            .forEach(({ event }) => violations.push(`PostHog received ${event}, which is not on the allowed list`));
    };

    const standIn = {
        apiRequests,
        libraryRequests,

        answer: async (route) => {
            const request = route.request();
            const { pathname } = new URL(request.url());

            if (LibraryPath.test(pathname)) {
                libraryRequests.push(request.url());
                await settings.libraryReady;

                return route.fulfill({ headers: CorsHeaders, contentType: "text/javascript", body: settings.library });
            }

            apiRequests.push(request.url());

            if (RemoteConfigPath.test(pathname)) return answerJson(route, settings.project);
            if ([EventsPath, RecordingPath].includes(pathname)) record(request);
            else violations.push(`PostHog called ${pathname}`);

            return answerJson(route, { status: 1 });
        },

        switchRecordingOn: () => {
            settings.project = { ...settings.project, sessionRecording: { endpoint: RecordingPath } };
        },

        switchSurveysOn: () => {
            settings.project = { ...settings.project, surveys: true };
        },

        holdLibrary: () => {
            const { promise, resolve } = Promise.withResolvers();

            settings.libraryReady = promise;

            return resolve;
        },

        tamperLibrary: () => {
            settings.library = Buffer.concat([Library, Buffer.from(" ")]);
        },

        getEvents: (name) => events.filter(({ event }) => event === name),

        getClicks: () => standIn.getEvents("$autocapture")
            .map(({ properties }) => properties)
            .filter(({ $elements_chain: chain }) => chain.includes(CountedButton)),

        waitForClicks: async (count) => {
            await expect.poll(() => standIn.getClicks().length, { message: "clicks on the counted button", timeout: 15_000 }).toBe(count);

            return standIn.getClicks();
        },

        getNamesContaining: (text) => events.filter((event) => JSON.stringify(event).includes(text)).map(({ event }) => event),

        getUncutAddresses: () => collectStrings(events).flatMap(readChainValues).filter((text) => UncutAddressPattern.test(text)),

        getRecorded: (type) => standIn.getEvents("$snapshot")
            .flatMap(({ properties }) => properties.$snapshot_data ?? [])
            .filter((snapshot) => snapshot.type === type),

        getRecordedPages: () => standIn.getRecorded(RecordedPageType).map(({ data }) => data.href),

        getRecordedRequests: () => standIn.getRecorded(RecordedPluginType)
            .filter(({ data }) => data.plugin === NetworkPlugin)
            .flatMap(({ data }) => data.payload?.requests ?? []),

        waitForEvents: async (name, count) => {
            await expect.poll(() => standIn.getEvents(name).length, { message: `${name} events`, timeout: 15_000 }).toBe(count);

            return standIn.getEvents(name).map(({ properties }) => properties);
        },

        getStored: async () => {
            const cookies = await page.context().cookies();
            const storage = await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]);
            const [localKeys, sessionKeys] = storage.map((keys) => keys.filter(isPostHogKey).sort());

            return {
                cookies: cookies.map(({ name }) => name).filter(isPostHogKey).sort(),
                localStorage: localKeys,
                sessionStorage: sessionKeys,
            };
        },

        isRecording: () => page.evaluate(() => Boolean(window.posthog?.sessionRecordingStarted())),

        countRecorderStarts: () => page.addInitScript((librarySrc) => {
            window.recorderStarts = 0;

            // This listener runs before the script's own onload, so the count is in place when PostHog starts.
            document.addEventListener("load", ({ target }) => {
                if (target.src !== librarySrc) return;

                const { rrweb } = window.__PosthogExtensions__;

                rrweb.record = new Proxy(rrweb.record, {
                    apply: (startRecorder, owner, options) => {
                        window.recorderStarts += 1;

                        return Reflect.apply(startRecorder, owner, options);
                    },
                });
            }, { capture: true });
        }, core.PostHogConfig.library.src),

        getRecorderStarts: () => page.evaluate(() => window.recorderStarts),

        verify: () => expect(violations).toEqual([]),
    };

    return standIn;
};
