import {
    MONITORS,
    INTERVAL_SECONDS,
    WINDOW_DAYS,
    CHECK_TIMEOUT_MS,
} from "./monitors.js";
import { planAlert } from "./alerts.js";
import { sendNtfy } from "./notify.js";
import {
    ADMIN_RESOLVED_LIMIT,
    addIncidentUpdate,
    createIncident,
    deleteIncident,
    listIncidents,
    renameIncident,
} from "./incidents.js";

const DAY_MS = 86_400_000;
const PRUNE_DAYS = WINDOW_DAYS + 2;

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const path = url.pathname;

        if (path === "/api/status") {
            if (request.method !== "GET") {
                return json({ error: "method_not_allowed" }, 405);
            }
            return handleStatus(env);
        }

        if (path === "/api/incidents") {
            if (request.method !== "GET") {
                return json({ error: "method_not_allowed" }, 405);
            }
            return json(await listIncidents(env));
        }

        if (path.startsWith("/api/admin/")) {
            return handleAdmin(request, env, path);
        }

        return new Response("Not found", {
            status: 404,
            headers: { "content-type": "text/plain; charset=utf-8" },
        });
    },

    async scheduled(controller, env, ctx) {
        await runChecks(env);
    },
};

// Admin API

async function handleAdmin(request, env, path) {
    if (!env.ADMIN_TOKEN) {
        return json({ error: "admin_not_configured" }, 503);
    }

    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token || !timingSafeEqual(token, env.ADMIN_TOKEN)) {
        return json({ error: "unauthorized" }, 401);
    }

    if (path === "/api/admin/session") {
        if (request.method !== "GET") {
            return json({ error: "method_not_allowed" }, 405);
        }
        return json({ ok: true });
    }

    if (path === "/api/admin/incidents") {
        if (request.method === "GET") {
            return json(await listIncidents(env, ADMIN_RESOLVED_LIMIT));
        }
        if (request.method !== "POST") {
            return json({ error: "method_not_allowed" }, 405);
        }
        const input = await readJson(request);
        if (!input) return json({ error: "invalid_json" }, 400);
        return respond(await createIncident(env, input), 201);
    }

    const match = path.match(
        /^\/api\/admin\/incidents\/(\d+)(?:\/(updates))?$/,
    );
    if (!match) return json({ error: "not_found" }, 404);

    const id = Number(match[1]);
    const isUpdates = match[2] === "updates";

    if (isUpdates) {
        if (request.method !== "POST") {
            return json({ error: "method_not_allowed" }, 405);
        }
        const input = await readJson(request);
        if (!input) return json({ error: "invalid_json" }, 400);
        return respond(await addIncidentUpdate(env, id, input));
    }

    if (request.method === "PATCH" || request.method === "PUT") {
        const input = await readJson(request);
        if (!input) return json({ error: "invalid_json" }, 400);
        return respond(await renameIncident(env, id, input));
    }

    if (request.method === "DELETE") {
        return respond(await deleteIncident(env, id));
    }

    return json({ error: "method_not_allowed" }, 405);
}

function respond(result, successStatus = 200) {
    if (result.error === "not_found") {
        return json({ error: "not_found" }, 404);
    }
    if (result.error) {
        return json({ error: result.error }, 400);
    }
    return json(result, successStatus);
}

async function readJson(request) {
    try {
        return await request.json();
    } catch {
        return null;
    }
}

function timingSafeEqual(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

// API

async function handleStatus(env) {
    const now = Date.now();
    const { results } = await env.DB.prepare(
        "SELECT monitor, checked_at, ok, status_code, latency_ms, error, uptime_pct, days_json FROM monitor_state",
    ).all();

    const states = new Map(results.map((row) => [row.monitor, row]));
    const emptyDays = () =>
        windowDayList(now).map((day) => ({
            day,
            uptimePct: null,
            total: 0,
            ok: 0,
        }));

    const monitors = MONITORS.map((monitor) => {
        const state = states.get(monitor.id);
        if (!state) {
            return {
                id: monitor.id,
                name: monitor.name,
                description: monitor.description,
                url: monitor.href,
                status: "unknown",
                statusCode: null,
                latencyMs: null,
                checkedAt: null,
                error: null,
                uptimePct: null,
                days: emptyDays(),
            };
        }

        let days;
        try {
            days = JSON.parse(state.days_json);
        } catch {
            days = emptyDays();
        }

        return {
            id: monitor.id,
            name: monitor.name,
            description: monitor.description,
            url: monitor.href,
            status: state.ok ? "up" : "down",
            statusCode: state.status_code,
            latencyMs: state.latency_ms,
            checkedAt: state.checked_at,
            error: state.error,
            uptimePct: state.uptime_pct,
            days,
        };
    });

    const known = monitors.filter((m) => m.checkedAt !== null);
    const lastCheckedAt = known.length
        ? Math.max(...known.map((m) => m.checkedAt))
        : null;
    const staleAfterMs = INTERVAL_SECONDS * 3 * 1000;
    const stale = lastCheckedAt === null || now - lastCheckedAt > staleAfterMs;
    const downCount = monitors.filter((m) => m.status === "down").length;

    let overall;
    if (known.length === 0) overall = "unknown";
    else if (stale) overall = "stale";
    else if (downCount > 0) overall = "outage";
    else overall = "operational";

    return json({
        generatedAt: now,
        intervalSeconds: INTERVAL_SECONDS,
        windowDays: WINDOW_DAYS,
        overall,
        downCount,
        lastCheckedAt,
        monitors,
    });
}

// Checks (cron)

async function runChecks(env) {
    await Promise.all(
        MONITORS.map(async (monitor) => {
            const [previous, result] = await Promise.all([
                loadPrevious(env, monitor.id),
                checkMonitor(monitor),
            ]);
            const checkedAt = Date.now();
            await recordResult(env, monitor, checkedAt, result, previous);
        }),
    );

    const cutoff = Date.now() - PRUNE_DAYS * DAY_MS;
    await env.DB.batch([
        env.DB.prepare("DELETE FROM checks WHERE checked_at < ?").bind(cutoff),
        env.DB.prepare("DELETE FROM daily_stats WHERE day < ?").bind(
            dayString(cutoff),
        ),
    ]);
}

async function loadPrevious(env, monitorId) {
    return env.DB.prepare(
        "SELECT consecutive_failures, down_since, alerted_down, last_alert_at FROM monitor_state WHERE monitor = ?",
    )
        .bind(monitorId)
        .first();
}

async function checkMonitor(monitor) {
    const started = performance.now();
    try {
        const response = await fetch(monitor.url, {
            method: "GET",
            redirect: "follow",
            headers: {
                "user-agent": "himc29-status/1.0 (+https://status.himc29.dev)",
            },
            signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        });

        if (response.body) {
            await response.body.cancel().catch(() => {});
        }

        const latencyMs = Math.max(0, Math.round(performance.now() - started));
        if (response.status !== monitor.expectStatus) {
            return {
                ok: false,
                statusCode: response.status,
                latencyMs,
                error: `HTTP ${response.status}`,
            };
        }
        return {
            ok: true,
            statusCode: response.status,
            latencyMs,
            error: null,
        };
    } catch (err) {
        const timedOut =
            err?.name === "TimeoutError" || err?.name === "AbortError";
        return {
            ok: false,
            statusCode: null,
            latencyMs: null,
            error: timedOut
                ? `Timed out after ${CHECK_TIMEOUT_MS / 1000}s`
                : "Network error",
        };
    }
}

async function recordResult(env, monitor, checkedAt, result, previous) {
    const monitorId = monitor.id;
    const day = dayString(checkedAt);
    const plan = planAlert({ monitor, result, previous, checkedAt });

    await env.DB.batch([
        env.DB.prepare(
            "INSERT INTO checks (monitor, checked_at, ok, status_code, latency_ms, error) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(
            monitorId,
            checkedAt,
            result.ok ? 1 : 0,
            result.statusCode,
            result.latencyMs,
            result.error,
        ),
        env.DB.prepare(
            `INSERT INTO daily_stats (monitor, day, total, ok, latency_sum)
       VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(monitor, day) DO UPDATE SET
         total = total + 1,
         ok = ok + excluded.ok,
         latency_sum = latency_sum + excluded.latency_sum`,
        ).bind(monitorId, day, result.ok ? 1 : 0, result.latencyMs ?? 0),
    ]);

    // Rebuild the 60-day summary for this monitor and store it alongside
    // the latest state so /api/status only has to read 5 rows.
    const dayList = windowDayList(checkedAt);
    const { results } = await env.DB.prepare(
        "SELECT day, total, ok FROM daily_stats WHERE monitor = ? AND day >= ?",
    )
        .bind(monitorId, dayList[0])
        .all();

    const byDay = new Map(results.map((row) => [row.day, row]));
    let totalAll = 0;
    let okAll = 0;
    const days = dayList.map((d) => {
        const row = byDay.get(d);
        if (!row || row.total === 0) {
            return { day: d, uptimePct: null, total: 0, ok: 0 };
        }
        totalAll += row.total;
        okAll += row.ok;
        return {
            day: d,
            uptimePct: round2((row.ok / row.total) * 100),
            total: row.total,
            ok: row.ok,
        };
    });

    const uptimePct = totalAll > 0 ? round2((okAll / totalAll) * 100) : null;

    await env.DB.prepare(
        `INSERT INTO monitor_state (monitor, checked_at, ok, status_code, latency_ms, error, uptime_pct, days_json, consecutive_failures, down_since, alerted_down, last_alert_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(monitor) DO UPDATE SET
       checked_at = excluded.checked_at,
       ok = excluded.ok,
       status_code = excluded.status_code,
       latency_ms = excluded.latency_ms,
       error = excluded.error,
       uptime_pct = excluded.uptime_pct,
       days_json = excluded.days_json,
       consecutive_failures = excluded.consecutive_failures,
       down_since = excluded.down_since,
       alerted_down = excluded.alerted_down,
       last_alert_at = excluded.last_alert_at`,
    )
        .bind(
            monitorId,
            checkedAt,
            result.ok ? 1 : 0,
            result.statusCode,
            result.latencyMs,
            result.error,
            uptimePct,
            JSON.stringify(days),
            plan.failures,
            plan.downSince,
            plan.alertedDown,
            plan.lastAlertAt,
        )
        .run();

    if (plan.alert) {
        await sendNtfy(env, plan.alert);
    }
}

// Helpers

function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
        },
    });
}

function dayString(timestamp) {
    return new Date(timestamp).toISOString().slice(0, 10);
}

function windowDayList(timestamp) {
    const todayStart = Math.floor(timestamp / DAY_MS) * DAY_MS;
    const days = [];
    for (let i = WINDOW_DAYS - 1; i >= 0; i--) {
        days.push(dayString(todayStart - i * DAY_MS));
    }
    return days;
}

function round2(value) {
    return Math.round(value * 100) / 100;
}
