/**
 * Centiment
 *
 * @author    Rostyslav Kozar
 * @copyright Centiment LLC.
 * @link      https://centiment.co
 *
 */

import { defineConfig } from "@playwright/test";

// Chromium sends what a page sends as it closes past Playwright's routes, so every browser's traffic goes to a proxy that does not exist.
const DeadProxy = "http://127.0.0.1:9";

export default defineConfig({
    testDir: "scripts",
    testMatch: "*.spec.js",
    fullyParallel: true,
    reporter: [["list"]],
    use: {
        headless: true,
        proxy: { server: DeadProxy },
    },
    projects: [
        { name: "chromium", use: { browserName: "chromium" } },
        { name: "firefox", use: { browserName: "firefox" } },
        { name: "webkit", use: { browserName: "webkit" } },
    ],
});
