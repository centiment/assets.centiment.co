/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { readFileSync } from "node:fs";
import vm from "node:vm";

export const ScriptSource = readFileSync(new URL("../../v1/posthog.js", import.meta.url), "utf8");

const loadCore = () => {
    vm.runInThisContext(ScriptSource, { filename: "posthog.js" });

    const core = globalThis.__centimentPostHogCore;

    delete globalThis.__centimentPostHogCore;

    return core;
};

export const core = loadCore();
