const TOKEN_KEY = "himc29-status-admin-token";
const STATUSES = ["investigating", "identified", "monitoring", "resolved"];
const STATUS_LABELS = {
    investigating: "Investigating",
    identified: "Identified",
    monitoring: "Monitoring",
    resolved: "Resolved",
};

const loginView = document.getElementById("login-view");
const adminView = document.getElementById("admin-view");
const loginForm = document.getElementById("login-form");
const loginNote = document.getElementById("login-note");
const tokenInput = document.getElementById("token");
const createForm = document.getElementById("create-form");
const createNote = document.getElementById("create-note");
const adminList = document.getElementById("admin-list");
const logoutButton = document.getElementById("logout");

let token = sessionStorage.getItem(TOKEN_KEY) ?? "";
let incidents = { active: [], resolved: [] };

init();

async function init() {
    fillStatusSelects();

    if (token) {
        try {
            await api("/api/admin/session");
            showAdmin();
            await loadIncidents();
            return;
        } catch {
            token = "";
            sessionStorage.removeItem(TOKEN_KEY);
        }
    }

    showLogin();
}

function fillStatusSelects(root = document) {
    for (const select of root.querySelectorAll("select[data-statuses]")) {
        select.innerHTML = STATUSES.map(
            (status) =>
                `<option value="${status}">${STATUS_LABELS[status]}</option>`,
        ).join("");
    }
}

function showLogin() {
    loginView.hidden = false;
    adminView.hidden = true;
    tokenInput.focus();
}

function showAdmin() {
    loginView.hidden = true;
    adminView.hidden = false;
}

function signOut() {
    token = "";
    sessionStorage.removeItem(TOKEN_KEY);
    incidents = { active: [], resolved: [] };
    adminList.replaceChildren();
    showLogin();
}

// API

async function api(path, options = {}) {
    const res = await fetch(path, {
        ...options,
        headers: {
            authorization: `Bearer ${token}`,
            ...(options.body ? { "content-type": "application/json" } : {}),
            ...(options.headers ?? {}),
        },
    });

    if (res.status === 401) {
        signOut();
        throw new Error("unauthorized");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
}

async function loadIncidents() {
    incidents = await api("/api/admin/incidents");
    renderIncidents();
}

// Rendering

function renderIncidents() {
    const all = [...incidents.active, ...incidents.resolved];

    if (all.length === 0) {
        const empty = document.createElement("p");
        empty.className = "admin-empty";
        empty.textContent = "No incidents yet.";
        adminList.replaceChildren(empty);
        return;
    }

    adminList.replaceChildren(...all.map(buildIncidentCard));
}

function buildIncidentCard(incident) {
    const card = document.createElement("article");
    card.className = "admin-incident";
    card.dataset.id = String(incident.id);
    card.dataset.title = incident.title;
    card.dataset.resolved = incident.resolvedAt ? "true" : "false";

    const updates = incident.updates
        .map(
            (update) => `
        <li class="update">
            <div class="update-head">
                <span class="chip" data-status="${update.status}">${STATUS_LABELS[update.status] ?? "Update"}</span>
                <time class="update-time">${escapeHtml(formatWhen(update.createdAt))}</time>
            </div>
            <p class="update-body">${escapeHtml(update.body)}</p>
        </li>`,
        )
        .join("");

    card.innerHTML = `
        <header class="admin-incident-head">
            <div class="admin-incident-title">
                <h2>${escapeHtml(incident.title)}</h2>
                <span class="chip" data-status="${incident.status}">${STATUS_LABELS[incident.status] ?? "Update"}</span>
            </div>
            <p class="admin-incident-meta">
                Updated ${escapeHtml(formatWhen(incident.updatedAt))}${
                    incident.resolvedAt
                        ? `, resolved ${escapeHtml(formatWhen(incident.resolvedAt))}`
                        : ""
                }
            </p>
        </header>

        <ol class="update-list">${updates}</ol>

        <form class="admin-form update-form">
            <div class="update-form-row">
                <select name="status" data-statuses aria-label="Update status"></select>
                <textarea name="body" rows="2" maxlength="2000" placeholder="What changed?" required></textarea>
            </div>
            <div class="admin-actions">
                <button type="submit">Post update</button>
                <button type="button" class="link-button" data-action="rename">Rename</button>
                <button type="button" class="link-button danger" data-action="delete">Delete</button>
            </div>
            <p class="form-note" hidden></p>
        </form>
    `;

    fillStatusSelects(card);
    const statusSelect = card.querySelector('select[name="status"]');
    if (statusSelect) statusSelect.value = incident.status;

    return card;
}

// Events

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const value = tokenInput.value.trim();
    if (!value) return;

    token = value;
    try {
        await api("/api/admin/session");
        sessionStorage.setItem(TOKEN_KEY, token);
        tokenInput.value = "";
        note(loginNote, "");
        showAdmin();
        await loadIncidents();
    } catch (error) {
        token = "";
        note(
            loginNote,
            error.message === "unauthorized"
                ? "That token was not accepted."
                : error.message,
        );
    }
});

logoutButton.addEventListener("click", signOut);

createForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(createForm);

    try {
        await api("/api/admin/incidents", {
            method: "POST",
            body: JSON.stringify({
                title: data.get("title"),
                status: data.get("status"),
                body: data.get("body"),
            }),
        });
        createForm.reset();
        note(createNote, "");
        await loadIncidents();
    } catch (error) {
        note(createNote, error.message);
    }
});

adminList.addEventListener("submit", async (event) => {
    const form = event.target.closest(".update-form");
    if (!form) return;
    event.preventDefault();

    const card = form.closest(".admin-incident");
    const body = form.elements.body.value.trim();
    if (!body) return;

    setBusy(form, true);
    try {
        await api(`/api/admin/incidents/${card.dataset.id}/updates`, {
            method: "POST",
            body: JSON.stringify({
                status: form.elements.status.value,
                body,
            }),
        });
        await loadIncidents();
    } catch (error) {
        note(form.querySelector(".form-note"), error.message);
        setBusy(form, false);
    }
});

adminList.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;

    const card = button.closest(".admin-incident");
    const id = card.dataset.id;
    const action = button.dataset.action;
    const formNote = card.querySelector(".update-form .form-note");

    try {
        if (action === "delete") {
            if (!confirm("Delete this incident and all of its updates?")) {
                return;
            }
            await api(`/api/admin/incidents/${id}`, { method: "DELETE" });
        } else if (action === "rename") {
            const title = prompt("New title", card.dataset.title);
            if (!title || title.trim() === card.dataset.title) return;
            await api(`/api/admin/incidents/${id}`, {
                method: "PATCH",
                body: JSON.stringify({ title }),
            });
        } else {
            return;
        }
        await loadIncidents();
    } catch (error) {
        note(formNote, error.message);
    }
});

// Helpers

function note(element, message) {
    if (!element) return;
    element.textContent = message;
    element.hidden = !message;
}

function setBusy(form, busy) {
    for (const element of form.querySelectorAll("button, textarea, select")) {
        element.disabled = busy;
    }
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

function escapeHtml(value) {
    return String(value).replace(
        /[&<>"']/g,
        (char) =>
            ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
            })[char],
    );
}
