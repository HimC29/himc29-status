// Monitor definitions and shared timing constants.

export const INTERVAL_SECONDS = 120; // keep in sync with triggers.crons in wrangler.jsonc
export const WINDOW_DAYS = 60;
export const CHECK_TIMEOUT_MS = 10_000;

export const MONITORS = [
    {
        id: "portfolio",
        name: "himc29.dev",
        description: "Portfolio",
        url: "https://himc29.dev",
        href: "https://himc29.dev",
        expectStatus: 200,
    },
    {
        id: "whosebio",
        name: "whosebio.himc29.dev",
        description: "Daily TikTok bio guessing game",
        url: "https://whosebio.himc29.dev/api/daily",
        href: "https://whosebio.himc29.dev",
        expectStatus: 200,
    },
    {
        id: "url@himc29",
        name: "url.himc29.dev",
        description: "URL shortener",
        url: "https://url.himc29.dev/api/health",
        href: "https://url.himc29.dev",
        expectStatus: 200,
    },
    {
        id: "homelab-mon",
        name: "homelabmon.himc29.dev",
        description: "Home lab monitoring dashboard",
        url: "https://homelabmon.himc29.dev/api/health",
        href: "https://homelabmon.himc29.dev",
        expectStatus: 200,
    },
    {
        id: "shellrc",
        name: "shellrc.himc29.dev",
        description: "Shell RC web controller",
        url: "https://shellrc.himc29.dev",
        href: "https://shellrc.himc29.dev",
        expectStatus: 200,
    },
    {
        id: "status",
        name: "status.himc29.dev",
        description: "This status page",
        url: "https://status.himc29.dev/api/status",
        href: "https://status.himc29.dev",
        expectStatus: 200,
    },
];
