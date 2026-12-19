// Incident threads: a titled incident with a stream of status updates.
// The latest status and timestamps live on the incident row for fast listing.

export const INCIDENT_STATUSES = [
    "investigating",
    "identified",
    "monitoring",
    "resolved",
];

const MAX_TITLE = 160;
const MAX_BODY = 2000;
const PUBLIC_RESOLVED_LIMIT = 10;
export const ADMIN_RESOLVED_LIMIT = 50;

export async function listIncidents(
    env,
    resolvedLimit = PUBLIC_RESOLVED_LIMIT,
) {
    const active = await env.DB.prepare(
        "SELECT id, title, status, created_at, updated_at, resolved_at FROM incidents WHERE resolved_at IS NULL ORDER BY updated_at DESC, id DESC",
    ).all();

    const resolved = await env.DB.prepare(
        "SELECT id, title, status, created_at, updated_at, resolved_at FROM incidents WHERE resolved_at IS NOT NULL ORDER BY resolved_at DESC, id DESC LIMIT ?",
    )
        .bind(resolvedLimit)
        .all();

    const rows = [...active.results, ...resolved.results];
    const updates = await loadUpdates(
        env,
        rows.map((row) => row.id),
    );

    const shape = (row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        resolvedAt: row.resolved_at,
        updates: updates.get(row.id) ?? [],
    });

    return {
        active: active.results.map(shape),
        resolved: resolved.results.map(shape),
    };
}

async function loadUpdates(env, ids) {
    const byIncident = new Map();
    if (ids.length === 0) return byIncident;

    const placeholders = ids.map(() => "?").join(", ");
    const { results } = await env.DB.prepare(
        `SELECT id, incident_id, status, body, created_at FROM incident_updates WHERE incident_id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
    )
        .bind(...ids)
        .all();

    for (const row of results) {
        const list = byIncident.get(row.incident_id) ?? [];
        list.push({
            id: row.id,
            status: row.status,
            body: row.body,
            createdAt: row.created_at,
        });
        byIncident.set(row.incident_id, list);
    }

    return byIncident;
}

export async function createIncident(env, input) {
    const title = cleanTitle(input?.title);
    if (title.error) return { error: title.error };
    const body = cleanBody(input?.body);
    if (body.error) return { error: body.error };
    const status = normalizeStatus(input?.status);
    if (!status) return { error: "invalid_status" };

    const now = Date.now();
    const resolvedAt = status === "resolved" ? now : null;

    const result = await env.DB.prepare(
        "INSERT INTO incidents (title, status, created_at, updated_at, resolved_at) VALUES (?, ?, ?, ?, ?)",
    )
        .bind(title.value, status, now, now, resolvedAt)
        .run();

    const id = result.meta.last_row_id;
    await env.DB.prepare(
        "INSERT INTO incident_updates (incident_id, status, body, created_at) VALUES (?, ?, ?, ?)",
    )
        .bind(id, status, body.value, now)
        .run();

    return { id };
}

export async function addIncidentUpdate(env, id, input) {
    const status = normalizeStatus(input?.status);
    if (!status) return { error: "invalid_status" };
    const body = cleanBody(input?.body);
    if (body.error) return { error: body.error };

    const existing = await env.DB.prepare(
        "SELECT id, resolved_at FROM incidents WHERE id = ?",
    )
        .bind(id)
        .first();
    if (!existing) return { error: "not_found" };

    const now = Date.now();
    const resolvedAt =
        status === "resolved" ? (existing.resolved_at ?? now) : null;

    await env.DB.batch([
        env.DB.prepare(
            "INSERT INTO incident_updates (incident_id, status, body, created_at) VALUES (?, ?, ?, ?)",
        ).bind(id, status, body.value, now),
        env.DB.prepare(
            "UPDATE incidents SET status = ?, updated_at = ?, resolved_at = ? WHERE id = ?",
        ).bind(status, now, resolvedAt, id),
    ]);

    return { ok: true };
}

export async function renameIncident(env, id, input) {
    const title = cleanTitle(input?.title);
    if (title.error) return { error: title.error };

    const result = await env.DB.prepare(
        "UPDATE incidents SET title = ?, updated_at = ? WHERE id = ?",
    )
        .bind(title.value, Date.now(), id)
        .run();

    if (result.meta.changes === 0) return { error: "not_found" };
    return { ok: true };
}

export async function deleteIncident(env, id) {
    const [, incident] = await env.DB.batch([
        env.DB.prepare(
            "DELETE FROM incident_updates WHERE incident_id = ?",
        ).bind(id),
        env.DB.prepare("DELETE FROM incidents WHERE id = ?").bind(id),
    ]);

    if (incident.meta.changes === 0) return { error: "not_found" };
    return { ok: true };
}

function cleanTitle(value) {
    if (typeof value !== "string") return { error: "title_required" };
    const title = value.trim().replace(/\s+/g, " ");
    if (!title) return { error: "title_required" };
    if (title.length > MAX_TITLE) return { error: "title_too_long" };
    return { value: title };
}

function cleanBody(value) {
    if (typeof value !== "string") return { error: "body_required" };
    const body = value.trim();
    if (!body) return { error: "body_required" };
    if (body.length > MAX_BODY) return { error: "body_too_long" };
    return { value: body };
}

function normalizeStatus(value) {
    if (value === undefined || value === null || value === "") {
        return "investigating";
    }
    return INCIDENT_STATUSES.includes(value) ? value : null;
}
