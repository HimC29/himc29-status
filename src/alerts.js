// Decides when a check result should produce an alert, and tracks the
// bookkeeping needed to avoid duplicate notifications.

export const FAILURES_BEFORE_ALERT = 2;
export const REMINDER_MS = 60 * 60 * 1000;

export function planAlert({ monitor, result, previous, checkedAt }) {
    const failures = result.ok ? 0 : (previous?.consecutive_failures ?? 0) + 1;
    const downSince = result.ok ? null : (previous?.down_since ?? checkedAt);

    let alertedDown = previous?.alerted_down ?? 0;
    let lastAlertAt = previous?.last_alert_at ?? null;
    let alert = null;

    if (result.ok) {
        if (alertedDown) {
            const duration = previous?.down_since
                ? humanDuration(checkedAt - previous.down_since)
                : null;
            alert = {
                kind: "recovery",
                title: `${monitor.name} is back up`,
                message: duration
                    ? `${monitor.name} recovered after ${duration}.`
                    : `${monitor.name} recovered.`,
                priority: "default",
                tags: "white_check_mark",
            };
            alertedDown = 0;
            lastAlertAt = null;
        }
    } else if (!alertedDown && failures >= FAILURES_BEFORE_ALERT) {
        alert = {
            kind: "down",
            title: `${monitor.name} is down`,
            message: `${monitor.name} failed ${failures} checks in a row. ${result.error ?? "No response"}.`,
            priority: "high",
            tags: "rotating_light",
        };
        alertedDown = 1;
        lastAlertAt = checkedAt;
    } else if (
        alertedDown &&
        checkedAt - (lastAlertAt ?? downSince) >= REMINDER_MS
    ) {
        alert = {
            kind: "reminder",
            title: `Still down: ${monitor.name}`,
            message: `${monitor.name} has been down for ${downSince ? humanDuration(checkedAt - downSince) : "a while"}. ${result.error ?? "No response"}.`,
            priority: "default",
            tags: "hourglass_flowing_sand",
        };
        lastAlertAt = checkedAt;
    }

    return { failures, downSince, alertedDown, lastAlertAt, alert };
}

export function humanDuration(ms) {
    const minutes = Math.max(1, Math.round(ms / 60_000));
    if (minutes < 60) return `${minutes} min`;

    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    if (hours < 24) {
        return remainder ? `${hours} h ${remainder} min` : `${hours} h`;
    }

    const days = Math.floor(hours / 24);
    const remainderHours = hours % 24;
    return remainderHours ? `${days} d ${remainderHours} h` : `${days} d`;
}
