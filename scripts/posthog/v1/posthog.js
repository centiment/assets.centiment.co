/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

(function () {
    "use strict";

    const ProjectTokenPattern = /^phc_[A-Za-z0-9]+$/;
    const TokenWarning = "Centiment PostHog: the script tag needs data-token with a PostHog project token such as phc_XXXXXXX, so PostHog does not load.";

    const BannerSelector = "[data-centiment-consent]";
    const NeverCaptureSelector = ".ph-no-capture";

    const PostHogConfig = {
        // The hash is the one posthog-js publishes for this version in dist/integrity.json, so both change together.
        library: {
            src: "https://us-assets.i.posthog.com/static/1.456.0/array.full.js",
            integrity: "sha384-SDSCgyjI1PL2x7RDste7HwLvGRGfAns5J1Ab5MH+Qf8Sq9zcG2m+ptOoWxfzHLjw",
        },
        // Nothing else leaves the page. The last three are the new pricing page's own events.
        allowedEvents: [
            "$pageview",
            "$pageleave",
            "$autocapture",
            "$rageclick",
            "$dead_click",
            "$dead_swipe",
            "$$heatmap",
            "$web_vitals",
            "$exception",
            "$snapshot",
            "billing_toggle",
            "credits_change",
            "methods_toggle",
        ],
        initOptions: {
            api_host: "https://us.i.posthog.com",
            defaults: "2026-08-30",
            opt_out_capturing_by_default: true,
            opt_out_persistence_by_default: true,
            opt_out_capturing_persistence_type: "cookie",
            advanced_disable_feature_flags: true,
            disable_external_dependency_loading: true,
            disable_surveys: true,
            person_profiles: "never",
            mask_personal_data_properties: true,
            internal_or_test_user_hostname: null,
            capture_heatmaps: true,
            capture_dead_clicks: {
                css_selector_ignorelist: [".ph-no-deadclick", NeverCaptureSelector, BannerSelector],
            },
            capture_performance: {
                web_vitals: true,
                network_timing: true,
            },
            capture_exceptions: true,
            enable_recording_console_log: true,
            session_recording: {
                maskAllInputs: true,
                recordHeaders: true,
                recordBody: false,
            },
            autocapture: {
                dom_event_allowlist: ["click", "change", "submit"],
                css_selector_ignorelist: [".ph-no-autocapture", "[data-ph-no-autocapture]", BannerSelector],
            },
            rageclick: {
                css_selector_ignorelist: [".ph-no-rageclick", NeverCaptureSelector, BannerSelector],
            },
        },
    };

    const AddressKeyPattern = /(?:_url|referrer)$/;
    const AddressValuePattern = /^(?:[a-z][a-z\d+.-]*:\/\/|mailto:|tel:|[/?#])/i;
    const WholeAddressPattern = /^(?:https?:\/\/|mailto:)[^\s"<>]*$/i;

    const RelativeAddressPattern = /^[/?]/;

    // A closing bracket or an apostrophe ends an address inside a text, as in url('...'), unless the bracket closes one of the address's own or more of the query follows.
    const EmbeddedAddressPattern = /((?:https?:\/\/|mailto:)[^\s"<>?#]*)[?#](?:\([^\s"'()<>]*\)|[^\s"')<>]|[)'](?=[^\s"(<>]*[&=]))*/gi;

    // PostHog sends a clicked element and its parents as one string of key="value" pairs, with the quotes inside a value escaped.
    const ElementsChainKey = "$elements_chain";
    const ChainAttributePattern = /([\w-]+)="((?:\\.|[^"\\])*)"/g;
    const EscapedChainQuote = '\\"';
    const ChainClassKey = "attr__class";
    const ChainTextKey = "text";

    const HeatmapKey = "$heatmap_data";
    const DroppedProperties = ["$elements"];
    const PageViewKeyPattern = /^\$(?:prev_)?pageview_/;

    // Every project's keys, not only this page's: the sites share their cookies, and one choice covers them all.
    const StoredKeyPattern = /^ph_(?:(?:opt_in_out_)?phc_|replay_pending_buffer_)/;

    // The tag's options, filled in at the end of the script, since Node has no page.
    const options = {
        token: null,
    };

    // An address can carry what a visitor typed into a form, so PostHog gets none of its query or fragment.
    const Addresses = {
        cut: (address) => address.split(/[?#]/, 1)[0],

        cutEmbedded: (text) => {
            if (WholeAddressPattern.test(text)) return Addresses.cut(text);

            return text.replace(EmbeddedAddressPattern, "$1");
        },

        cutEmbeddedInChain: (value) =>
            Addresses.cutEmbedded(value.replaceAll(EscapedChainQuote, '"')).replaceAll('"', EscapedChainQuote),

        cutChainAttribute: (attribute, key, value) => {
            if (key === ChainClassKey) return attribute;
            if (key === ChainTextKey || !AddressValuePattern.test(value)) return `${key}="${Addresses.cutEmbeddedInChain(value)}"`;

            return `${key}="${Addresses.cut(value)}"`;
        },

        cutChain: (chain) => chain.replace(ChainAttributePattern, Addresses.cutChainAttribute),

        cutHeatmap: (heatmap) => Object.entries(heatmap).reduce((pages, [address, points]) => {
            const page = Addresses.cut(address);

            return {
                ...pages,
                [page]: [...(pages[page] ?? []), ...points],
            };
        }, {}),

        cutNested: (value) => {
            if (typeof value === "string") return Addresses.cutEmbedded(value);
            if (Array.isArray(value)) return value.map(Addresses.cutNested);
            if (value === null || typeof value !== "object") return value;

            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, Addresses.cutNested(item)]));
        },

        cutProperty: ([key, value]) => {
            if (key === ElementsChainKey) return [key, Addresses.cutChain(String(value))];
            if (key === HeatmapKey) return [key, Addresses.cutHeatmap(value)];
            if (typeof value === "string" && AddressKeyPattern.test(key)) return [key, Addresses.cut(value)];

            return [key, Addresses.cutNested(value)];
        },

        cutEvent: (event) => ({
            ...event,
            properties: Object.fromEntries(
                Object.entries(event.properties)
                    .filter(([key]) => !DroppedProperties.includes(key))
                    .map(Addresses.cutProperty),
            ),
        }),

        // The recorder writes most addresses out in full, but not a form's action or a data attribute.
        cutRecordedAttribute: (_name, value) => {
            if (RelativeAddressPattern.test(value)) return Addresses.cut(value);

            return Addresses.cutEmbedded(value);
        },

        cutRecordedRequest: (request) => ({
            ...request,
            name: Addresses.cut(request.name),
        }),
    };

    const Rules = {
        canSend: (eventName, consent) => {
            if (!consent.analytics || !PostHogConfig.allowedEvents.includes(eventName)) return false;

            return eventName !== "$snapshot" || consent.recordingAllowed;
        },
    };

    const Stored = {
        remove: () => {
            Stored.expireCookies();

            // Reading localStorage or sessionStorage throws where the browser blocks storage.
            try {
                [window.localStorage, window.sessionStorage].forEach((storage) => Object.keys(storage)
                    .filter((key) => StoredKeyPattern.test(key))
                    .forEach((key) => storage.removeItem(key)));
            } catch {}
        },

        // consent.js leaves an undecided visitor's old cookies in place, so PostHog's own go here.
        expireCookies: () => {
            document.cookie.split("; ")
                .map((cookie) => cookie.split("=", 1)[0])
                .filter((name) => StoredKeyPattern.test(name))
                .forEach(Stored.expireCookie);
        },

        expireCookie: (name) => {
            const expired = `${name}=; path=/; max-age=0`;

            document.cookie = expired;
            document.cookie = `${expired}; domain=${window.location.hostname.split(".").slice(-2).join(".")}`;
        },
    };

    // The library's reset renews every id except the page view's, which would join the new ids to the visit before the no.
    const PageView = {
        isRefused: false,

        removeRefused: (event) => {
            if (!PageView.isRefused) return event;

            return {
                ...event,
                properties: Object.fromEntries(Object.entries(event.properties).filter(([key]) => !PageViewKeyPattern.test(key))),
            };
        },
    };

    const Loader = {
        start: () => {
            if (!window.centimentConsent) return;

            window.centimentConsent.onChange(({ analytics }) => {
                if (analytics) {
                    Loader.load();

                    return;
                }

                Stored.remove();
            });
        },

        load: () => {
            const { src, integrity } = PostHogConfig.library;

            if (window.posthog) {
                Loader.init();

                return;
            }

            if (document.querySelector(`script[src="${src}"]`)) return;

            document.head.append(Object.assign(document.createElement("script"), {
                src,
                integrity,
                crossOrigin: "anonymous",
                onload: Loader.init,
            }));
        },

        init: () => {
            const consent = window.centimentConsent.get();

            if (window.posthog.__loaded || !consent.analytics) return;

            window.posthog.init(options.token, {
                ...PostHogConfig.initOptions,
                consent_persistence_name: `ph_opt_in_out_${options.token}`,
                before_send: Loader.prepareEvent,
                disable_session_recording: !consent.recordingAllowed,
                session_recording: {
                    ...PostHogConfig.initOptions.session_recording,
                    maskAttributeFn: Addresses.cutRecordedAttribute,
                    maskCapturedNetworkRequestFn: Addresses.cutRecordedRequest,
                },
            });
            window.centimentConsent.onChange(Loader.syncWithConsent);
        },

        prepareEvent: (event) => {
            if (!event || !Rules.canSend(event.event, window.centimentConsent.get())) return null;

            return Addresses.cutEvent(PageView.removeRefused(event));
        },

        syncWithConsent: ({ analytics }) => {
            if (analytics) {
                window.posthog.opt_in_capturing({ captureEventName: false });

                return;
            }

            // Clearing the choice first stops the library from storing anything, the new ids of the reset included. Without the reset a later yes on this page brings the old ids back from memory.
            window.posthog.clear_opt_in_out_capturing();
            window.posthog.reset(true);
            PageView.isRefused = true;
        },
    };

    // In Node the tests read these sections, and the script stops before any page code.
    if (typeof window === "undefined") {
        globalThis.__centimentPostHogCore = { PostHogConfig, Addresses, Rules };

        return;
    }

    // The token is read while the script first runs, since document.currentScript is null once it has finished.
    const tag = document.currentScript;

    options.token = tag ? tag.getAttribute("data-token") : null;

    if (!ProjectTokenPattern.test(options.token)) {
        console.warn(TokenWarning);

        return;
    }

    // With both tags deferred and in order, consent.js has already run.
    if (window.centimentConsent) Loader.start();
    else document.addEventListener("DOMContentLoaded", Loader.start, { once: true });
})();
