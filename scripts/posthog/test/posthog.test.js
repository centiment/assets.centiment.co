/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { core } from "./fixtures/core.js";

const { Addresses, PostHogConfig, Rules } = core;
const integrity = createRequire(import.meta.url)("posthog-js/dist/integrity.json");

const cutProperties = (properties) => Addresses.cutEvent({ event: "$autocapture", properties }).properties;

describe("the library", () => {
    it("is the installed version, with the hash PostHog publishes for it", () => {
        assert.equal(PostHogConfig.library.src, `https://us-assets.i.posthog.com/static/${integrity.version}/array.full.js`);
        assert.equal(PostHogConfig.library.integrity, integrity.files["array.full.js"]);
    });
});

describe("Addresses.cutEvent", () => {
    it("cuts the query and fragment off every address property", () => {
        assert.deepEqual(
            cutProperties({ $current_url: "https://try.centiment.co/forms/?email=a@b.co#top", $referrer: "https://news.example.com/issue?id=7", $pathname: "/forms/" }),
            { $current_url: "https://try.centiment.co/forms/", $referrer: "https://news.example.com/issue", $pathname: "/forms/" },
        );
    });

    it("cuts a web or mailto address inside a longer text and keeps the rest", () => {
        assert.deepEqual(
            cutProperties({ $el_text: "#1 rated? See https://x.co/?email=a@b.co today", nested: [{ message: "at https://x.co/a.js?build=7:1" }, "mailto:hello@x.co?body=Annabel"] }),
            { $el_text: "#1 rated? See https://x.co/ today", nested: [{ message: "at https://x.co/a.js" }, "mailto:hello@x.co"] },
        );
    });

    it("cuts everything after a bracket in a query as well", () => {
        assert.deepEqual(
            cutProperties({
                whole: "https://x.co/a?utm_campaign=Brand%20(US)&email=a@b.co",
                wholePath: "https://x.co/leads(new)?email=a@b.co",
                unpaired: "https://x.co/a?name=:)Annabel",
                inText: "Opened https://x.co/a?utm_campaign=Brand%20(US)-spring&email=a@b.co today",
                unpairedInText: "Opened https://x.co/a?q=:)&email=a@b.co today",
                pathInText: "Sent to https://x.co/leads(new)?email=a@b.co today",
            }),
            {
                whole: "https://x.co/a",
                wholePath: "https://x.co/leads(new)",
                unpaired: "https://x.co/a",
                inText: "Opened https://x.co/a today",
                unpairedInText: "Opened https://x.co/a today",
                pathInText: "Sent to https://x.co/leads(new) today",
            },
        );
    });

    it("cuts everything after an apostrophe as well", () => {
        assert.deepEqual(
            cutProperties({
                inPath: "Opened https://x.co/O'Brien?email=a@b.co today",
                inQuery: "Opened https://x.co/a?name=O'Brien&email=a@b.co today",
                inFragment: "Opened https://x.co/a#name=O'Brien'&email=a@b.co today",
                whole: "https://x.co/O'Brien#O'Brien",
            }),
            {
                inPath: "Opened https://x.co/O'Brien today",
                inQuery: "Opened https://x.co/a today",
                inFragment: "Opened https://x.co/a today",
                whole: "https://x.co/O'Brien",
            },
        );
    });

    it("keeps the bracket that closes around an address, so a recorded style stays valid", () => {
        assert.deepEqual(
            cutProperties({
                trace: "at load (https://x.co/a.js?build=7:1:2)",
                style: 'src:url(https://x.co/f.eot?#iefix)format("embedded-opentype"),url(https://x.co/f.woff?v=1)format("woff")',
                backgrounds: "background:url(https://x.co/a.png?w=1)no-repeat,url(https://x.co/b.png?w=2)",
                quoted: "src:url('https://x.co/f.eot?#iefix')format('embedded-opentype'),url('https://x.co/f.woff?v=1')format('woff')",
            }),
            {
                trace: "at load (https://x.co/a.js)",
                style: 'src:url(https://x.co/f.eot)format("embedded-opentype"),url(https://x.co/f.woff)format("woff")',
                backgrounds: "background:url(https://x.co/a.png)no-repeat,url(https://x.co/b.png)",
                quoted: "src:url('https://x.co/f.eot')format('embedded-opentype'),url('https://x.co/f.woff')format('woff')",
            },
        );
    });

    it("cuts addresses in the elements chain, keeps class lists and leaves lookalikes whole", () => {
        assert.deepEqual(
            cutProperties({ $elements_chain: 'a.md:attr__class="md:pt-0 text-[#333]"attr__href="/forms/?email=a@b.co"attr__style="color:#333"attr__title="Source: \\"https://x.co/?email=a@b.co\\""text="Tip: ready?"' }),
            { $elements_chain: 'a.md:attr__class="md:pt-0 text-[#333]"attr__href="/forms/"attr__style="color:#333"attr__title="Source: \\"https://x.co/\\""text="Tip: ready?"' },
        );
    });

    it("files heatmap points of one page with different queries under one address", () => {
        assert.deepEqual(
            cutProperties({ $heatmap_data: { "https://x.co/a?b=1": [1], "https://x.co/a#c": [2, 3] } }),
            { $heatmap_data: { "https://x.co/a": [1, 2, 3] } },
        );
    });

    it("drops PostHog's raw elements, which the elements chain repeats", () => {
        assert.deepEqual(cutProperties({ $elements: [{ attr__href: "/?a=1" }], $event_type: "click" }), { $event_type: "click" });
    });
});

describe("Addresses.cutRecordedAttribute", () => {
    it("cuts a relative address and leaves a fragment, a colour and a class list whole", () => {
        assert.deepEqual(
            ["/forms?email=a@b.co", "?name=Ann Lee", "#icon", "#333", "md:pt-0 text-[#333]"].map((value) => Addresses.cutRecordedAttribute("data-value", value)),
            ["/forms", "", "#icon", "#333", "md:pt-0 text-[#333]"],
        );
    });
});

describe("Rules", () => {
    it("sends only allowed events, and only while Analytics is on", () => {
        assert.equal(Rules.canSend("$pageview", { analytics: true, recordingAllowed: false }), true);
        assert.equal(Rules.canSend("$identify", { analytics: true, recordingAllowed: true }), false);
        assert.equal(Rules.canSend("$pageview", { analytics: false, recordingAllowed: false }), false);
    });

    it("sends a replay only where the consent script allows recording", () => {
        assert.equal(Rules.canSend("$snapshot", { analytics: true, recordingAllowed: true }), true);
        assert.equal(Rules.canSend("$snapshot", { analytics: true, recordingAllowed: false }), false);
    });

    it("sends no replay under an older copy of the consent script, which has no answer about recording", () => {
        assert.equal(Boolean(Rules.canSend("$snapshot", { analytics: true, region: "US-NY" })), false);
    });
});
