const REFRESH_MS = 30_000;
const TICK_MS = 5_000;
const API_URL = "/api/status";
const INCIDENTS_URL = "/api/incidents";
const DEFAULT_DETAIL = "Hover or tap a day to see who was up.";
const INCIDENT_STATUS_LABELS = {
    investigating: "Investigating",
    identified: "Identified",
    monitoring: "Monitoring",
    resolved: "Resolved",
};

const overallEl = document.getElementById("overall");
const overallTitleEl = document.getElementById("overall-title");
const overallSubtitleEl = document.getElementById("overall-subtitle");
const serviceListEl = document.getElementById("service-list");
const refreshMetaEl = document.getElementById("refresh-meta");
const axisStartEl = document.getElementById("axis-start");
const axisMidEl = document.getElementById("axis-mid");
const axisEndEl = document.getElementById("axis-end");
const dayDetailEl = document.getElementById("day-detail");
const historyEl = document.getElementById("history");
const incidentThreadEl = document.getElementById("incident-thread");
const pastIncidentsEl = document.getElementById("past-incidents");
const incidentListEl = document.getElementById("incident-list");

let payload = null;
let incidents = { active: [], resolved: [] };
let lastFetchFailed = false;
let lastFetchAt = 0;
let selectedIndex = null;
let pinnedIndex = null;

// Data

async function refresh() {
    const [statusResult, incidentsResult] = await Promise.allSettled([
        fetchJson(API_URL),
        fetchJson(INCIDENTS_URL),
    ]);

    if (statusResult.status === "fulfilled") {
        payload = statusResult.value;
        lastFetchFailed = false;
        lastFetchAt = Date.now();
        renderServices();
    } else {
        lastFetchFailed = true;
    }

    if (incidentsResult.status === "fulfilled") {
        incidents = incidentsResult.value;
    }

    renderOverview();
    renderIncidents();
}

async function fetchJson(url) {
    const res = await fetch(url, {
        cache: "no-store",
        headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

// Headline

function renderOverview() {
    if (!payload) {
        if (lastFetchFailed) {
            setOverall(
                "error",
                "Can't load status",
                "The status API didn't respond. Retrying every 30 seconds.",
            );
            refreshMetaEl.textContent = "offline, retrying";
        } else {
            setOverall(
                "loading",
                "Checking status…",
                "Loading the latest check results.",
            );
        }
        return;
    }

    const { monitors, lastCheckedAt, intervalSeconds } = payload;
    const total = monitors.length;
    const intervalMin = Math.max(1, Math.round(intervalSeconds / 60));
    const checked = lastCheckedAt ? relTime(lastCheckedAt) : "never";

    let state = payload.overall;
    let title;
    let subtitle;

    if (lastFetchFailed) {
        state = "error";
        title = "Can't refresh status";
        subtitle = `Showing the last known results, checked ${checked}. Retrying every 30 seconds.`;
    } else if (state === "operational") {
        title = "All systems operational";
        subtitle = `All ${total} services are responding normally. Last checked ${checked}.`;
    } else if (state === "outage") {
        const down = monitors.filter((m) => m.status === "down");
        if (down.length === 1) {
            const service = down[0];
            title = `${service.name} is down`;
            const detail = service.error ? `${service.error}. ` : "";
            subtitle = `${detail}Last checked ${checked}. Checks run every ${intervalMin} minutes.`;
        } else {
            title = `${down.length} of ${total} services are down`;
            subtitle = `Down: ${down.map((m) => m.name).join(", ")}. Last checked ${checked}.`;
        }
    } else if (state === "stale") {
        title = "Checks have stopped";
        subtitle = `The last check was ${checked}. They should run every ${intervalMin} minutes.`;
    } else {
        title = "Waiting for the first check";
        subtitle =
            "Results will appear here after the next scheduled check runs.";
    }

    if (!lastFetchFailed && state !== "stale" && incidents.active.length > 0) {
        state = "incident";
        title = incidents.active[0].title;
        subtitle = incidentSubtitle(incidents.active);
    }

    setOverall(state, title, subtitle);
    refreshMetaEl.textContent = lastFetchFailed
        ? "offline, retrying"
        : `checked ${checked}`;
}

function incidentSubtitle(active) {
    const incident = active[0];
    const latest = incident.updates?.[0];
    const label = INCIDENT_STATUS_LABELS[incident.status] ?? "Update";
    const more =
        active.length > 1
            ? ` ${active.length - 1} more active incident${active.length > 2 ? "s" : ""}.`
            : "";
    const body = latest?.body ? ` ${latest.body}` : "";
    return `${label}, updated ${relTime(incident.updatedAt)}.${body}${more}`;
}

function setOverall(state, title, subtitle) {
    overallEl.dataset.state = state;
    overallTitleEl.textContent = title;
    overallSubtitleEl.textContent = subtitle;
}

// Services

function renderServices() {
    if (!payload) return;
    const { monitors, windowDays } = payload;

    const rows = monitors.map((monitor) => buildService(monitor, windowDays));
    serviceListEl.replaceChildren(...rows);

    renderAxis();

    const totalDays = dayEntries().length;
    if (selectedIndex !== null && selectedIndex >= totalDays) {
        selectedIndex = null;
    }
    if (pinnedIndex !== null && pinnedIndex >= totalDays) {
        pinnedIndex = null;
    }
    if (selectedIndex !== null) {
        setBarsActive(selectedIndex, true);
    }
    applySelection();
}

function dayEntries() {
    return payload?.monitors[0]?.days ?? [];
}

function buildService(monitor, windowDays) {
    const li = document.createElement("li");
    li.className = "service";
    li.dataset.status = monitor.status;

    const head = document.createElement("div");
    head.className = "service-head";

    const id = document.createElement("div");
    id.className = "service-id";

    const name = document.createElement("a");
    name.className = "service-name";
    name.href = monitor.url;
    name.target = "_blank";
    name.rel = "noopener";
    name.textContent = monitor.name;

    const status = document.createElement("span");
    status.className = "service-status";
    status.textContent = serviceStatusText(monitor);

    id.append(name, status);

    if (monitor.status === "up" && monitor.latencyMs !== null) {
        const latency = document.createElement("span");
        latency.className = "service-latency";
        latency.textContent = `${monitor.latencyMs} ms`;
        id.append(latency);
    }

    const uptime = document.createElement("div");
    uptime.className = "service-uptime";
    const pct = formatPct(monitor.uptimePct);
    if (pct === null) {
        uptime.textContent = "No uptime data yet";
    } else {
        const value = document.createElement("span");
        value.className = "uptime-value";
        value.textContent = `${pct} uptime`;
        const windowLabel = document.createElement("span");
        windowLabel.className = "uptime-window";
        windowLabel.textContent = ` over the past ${windowDays} days`;
        uptime.append(value, windowLabel);
    }

    head.append(id, uptime);

    const strip = document.createElement("div");
    strip.className = "strip";
    strip.setAttribute("role", "img");
    strip.setAttribute(
        "aria-label",
        `Daily uptime for ${monitor.name} over the past ${windowDays} days`,
    );

    monitor.days.forEach((entry, index) => {
        const bar = document.createElement("span");
        bar.className = "bar";
        bar.dataset.index = String(index);

        let level = "empty";
        if (entry.total > 0) {
            if (entry.ok === entry.total) level = "full";
            else if (entry.ok === 0) level = "down";
            else level = "partial";
        }
        bar.dataset.level = level;
        bar.title =
            entry.total > 0
                ? `${formatDay(entry.day)}: ${formatPct(entry.uptimePct)} uptime (${entry.ok}/${entry.total} checks)`
                : `${formatDay(entry.day)}: no data`;
        strip.append(bar);
    });

    li.append(head, strip);
    return li;
}

function renderAxis() {
    const days = dayEntries();
    if (days.length === 0) return;

    const start = days[0].day;
    const mid = days[Math.floor((days.length - 1) / 2)].day;
    const end = days[days.length - 1].day;

    axisStartEl.textContent = formatDayShort(start);
    axisStartEl.title = formatDay(start);
    axisMidEl.textContent = formatDayShort(mid);
    axisMidEl.title = formatDay(mid);
    axisEndEl.textContent = "Today";
    axisEndEl.title = formatDay(end);
}

// Incidents

function renderIncidents() {
    const active = incidents.active ?? [];
    const resolved = incidents.resolved ?? [];

    if (active.length === 0) {
        incidentThreadEl.hidden = true;
        incidentThreadEl.replaceChildren();
    } else {
        incidentThreadEl.hidden = false;
        incidentThreadEl.replaceChildren(
            ...active.map((incident) =>
                buildActiveIncident(incident, active.length > 1),
            ),
        );
    }

    pastIncidentsEl.hidden = resolved.length === 0;
    incidentListEl.replaceChildren(...resolved.map(buildPastIncident));
}

function buildActiveIncident(incident, showTitle) {
    const block = document.createElement("article");
    block.className = "incident-block";

    if (showTitle) {
        const title = document.createElement("h3");
        title.className = "incident-block-title";
        title.textContent = incident.title;
        block.append(title);
    }

    block.append(buildUpdateList(incident.updates));
    return block;
}

function buildPastIncident(incident) {
    const details = document.createElement("details");
    details.className = "incident-entry";

    const summary = document.createElement("summary");

    const title = document.createElement("span");
    title.className = "incident-title";
    title.textContent = incident.title;

    const meta = document.createElement("span");
    meta.className = "incident-meta";
    meta.textContent = incident.resolvedAt
        ? `Resolved ${formatDate(incident.resolvedAt)}`
        : "Resolved";

    summary.append(title, meta);
    details.append(summary, buildUpdateList(incident.updates));
    return details;
}

function buildUpdateList(updates) {
    const list = document.createElement("ol");
    list.className = "update-list";

    for (const update of updates) {
        const item = document.createElement("li");
        item.className = "update";

        const head = document.createElement("div");
        head.className = "update-head";

        const chip = document.createElement("span");
        chip.className = "chip";
        chip.dataset.status = update.status;
        chip.textContent = INCIDENT_STATUS_LABELS[update.status] ?? "Update";

        const time = document.createElement("time");
        time.className = "update-time";
        time.dateTime = new Date(update.createdAt).toISOString();
        time.textContent = formatWhen(update.createdAt);
        time.title = new Date(update.createdAt).toLocaleString();

        head.append(chip, time);

        const body = document.createElement("p");
        body.className = "update-body";
        body.textContent = update.body;

        item.append(head, body);
        list.append(item);
    }

    return list;
}

// Day inspection

function setSelectedDay(index) {
    if (index === selectedIndex) return;
    if (selectedIndex !== null) setBarsActive(selectedIndex, false);
    selectedIndex = index;
    if (selectedIndex !== null) setBarsActive(selectedIndex, true);
    applySelection();
}

function applySelection() {
    if (selectedIndex === null) {
        dayDetailEl.textContent = DEFAULT_DETAIL;
        dayDetailEl.dataset.active = "false";
        return;
    }
    dayDetailEl.textContent = summarizeDay(selectedIndex);
    dayDetailEl.dataset.active = "true";
}

function setBarsActive(index, active) {
    serviceListEl
        .querySelectorAll(`.bar[data-index="${index}"]`)
        .forEach((bar) => bar.classList.toggle("is-active", active));
}

function summarizeDay(index) {
    const monitors = payload?.monitors ?? [];
    const days = monitors[0]?.days ?? [];
    const entry = days[index];
    if (!entry) return DEFAULT_DETAIL;

    const day = entry.day;
    const isToday = index === days.length - 1;
    const labels = [];
    const issues = [];

    for (const monitor of monitors) {
        const dayEntry =
            monitor.days.find((d) => d.day === day) ?? monitor.days[index];
        if (!dayEntry || dayEntry.total === 0) continue;
        labels.push(monitor.name);
        if (dayEntry.ok < dayEntry.total) {
            const verb = dayEntry.ok === 0 ? "was down" : "had partial uptime";
            issues.push(`${monitor.name} ${verb}`);
        }
    }

    const prefix = isToday ? "Today so far" : formatDay(day);
    if (labels.length === 0) return `${prefix}: no data yet.`;
    if (issues.length === 0) {
        const all = labels.length === monitors.length;
        return `${prefix}: ${all ? "all services were" : "all checked services were"} up.`;
    }
    return `${prefix}: ${issues.join("; ")}.`;
}

// Interactions

serviceListEl.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse") return;
    const bar = event.target.closest(".bar");
    if (!bar) return;
    setSelectedDay(Number(bar.dataset.index));
});

serviceListEl.addEventListener("pointerleave", () => {
    setSelectedDay(pinnedIndex);
});

serviceListEl.addEventListener("click", (event) => {
    const bar = event.target.closest(".bar");
    if (!bar) return;
    const index = Number(bar.dataset.index);
    pinnedIndex = pinnedIndex === index ? null : index;
    setSelectedDay(index);
});

historyEl.addEventListener("keydown", (event) => {
    const days = dayEntries();
    if (days.length === 0) return;

    const last = days.length - 1;
    let next = selectedIndex;

    if (event.key === "ArrowLeft") {
        next = selectedIndex === null ? last : Math.max(0, selectedIndex - 1);
    } else if (event.key === "ArrowRight") {
        next =
            selectedIndex === null ? last : Math.min(last, selectedIndex + 1);
    } else if (event.key === "Home") {
        next = 0;
    } else if (event.key === "End") {
        next = last;
    } else if (event.key === "Escape") {
        pinnedIndex = null;
        setSelectedDay(null);
        event.preventDefault();
        return;
    } else {
        return;
    }

    event.preventDefault();
    pinnedIndex = next;
    setSelectedDay(next);
});

// Formatting

function serviceStatusText(monitor) {
    if (monitor.status === "up") return "Operational";
    if (monitor.status === "down") {
        return monitor.error ? `Down: ${monitor.error}` : "Down";
    }
    return "Awaiting first check";
}

function formatPct(pct) {
    if (pct === null || pct === undefined) return null;
    if (pct === 100) return "100%";
    return `${pct.toFixed(2)}%`;
}

function formatDay(day) {
    const date = new Date(`${day}T00:00:00Z`);
    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
    });
}

function formatDayShort(day) {
    const date = new Date(`${day}T00:00:00Z`);
    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
    });
}

function formatDate(ts) {
    return new Date(ts).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
}

function formatWhen(ts) {
    const date = new Date(ts);
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return date.toLocaleString("en-US", {
        ...(sameYear ? {} : { year: "numeric" }),
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
}

function relTime(ts) {
    if (!ts) return "never";
    const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (seconds < 5) return "just now";
    if (seconds < 60) return `${seconds}s ago`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 48) return `${hours} h ago`;
    return `${Math.round(hours / 24)} d ago`;
}

// Boot

refresh();
setInterval(refresh, REFRESH_MS);
setInterval(renderOverview, TICK_MS);

document.addEventListener("visibilitychange", () => {
    if (
        document.visibilityState === "visible" &&
        Date.now() - lastFetchAt > REFRESH_MS
    ) {
        refresh();
    }
});
