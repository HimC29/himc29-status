// Sends notifications through ntfy. The topic comes from a Worker secret and
// acts as the password on the public ntfy.sh server.

const DEFAULT_SERVER = "https://ntfy.sh";
const REQUEST_TIMEOUT_MS = 10_000;

export async function sendNtfy(env, { title, message, priority, tags }) {
    if (!env.NTFY_TOPIC) {
        console.warn("NTFY_TOPIC is not set, skipping notification");
        return false;
    }

    const server = (env.NTFY_SERVER || DEFAULT_SERVER).replace(/\/+$/, "");
    const headers = {
        "content-type": "text/plain; charset=utf-8",
        Title: title,
        Priority: priority || "default",
        Click: "https://status.himc29.dev",
    };
    if (tags) headers.Tags = tags;

    try {
        const response = await fetch(
            `${server}/${encodeURIComponent(env.NTFY_TOPIC)}`,
            {
                method: "POST",
                headers,
                body: message,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            },
        );
        if (!response.ok) {
            console.error(`ntfy responded with HTTP ${response.status}`);
            return false;
        }
        return true;
    } catch (error) {
        console.error("ntfy request failed", error);
        return false;
    }
}
