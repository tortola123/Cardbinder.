const SCRY = "https://api.scryfall.com";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
const COLOURS = { w:"White", u:"Blue", b:"Black", r:"Red", g:"Green", c:"Colourless" };
let next = null, busy = false, recent = false;
let activeDeck = null;       // the deck the visitor is currently adding cards to
let decks = null;            // cached list of the visitor's decks
let currentDeck = null;      // the deck shown on the deck page
const found = new Map();     // Scryfall cards from the latest searches, by id

/* ================= Session + backend calls (same pattern as ChordBook) ================= */
let session = null;
try { session = JSON.parse(localStorage.getItem("cbk")); } catch {}
function setSession(s) {
  session = s;
  try { s ? localStorage.setItem("cbk", JSON.stringify(s)) : localStorage.removeItem("cbk"); } catch {}
  decks = null;
  renderAccount();
}
async function api(path, opt = {}) {
  const res = await fetch("/api" + path, {
    method: opt.method,
    headers: { "Content-Type": "application/json", ...(session && { Authorization: "Bearer " + session.token }) },
    body: opt.body && JSON.stringify(opt.body)
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && session) setSession(null);
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}
async function loadDecks(force) {
  if (!session) return [];
  if (!decks || force) decks = await api("/decks");
  return decks;
}

/* ================= Search (Scryfall) ================= */
const picked = () => [...document.querySelectorAll(".colours button[aria-pressed=true]")].map(b => b.dataset.c);

async function loadSets() {
  try {
    const d = await (await fetch(SCRY + "/sets")).json();
    $("set").innerHTML = '<option value="">All sets</option>' +
      d.data.filter(s => !s.digital).map(s => `<option value="${esc(s.code)}">${esc(s.name)}</option>`).join("");
  } catch { /* dropdown just stays short if Scryfall is unreachable */ }
}

// What the visitor typed and picked
function buildQuery() {
  const parts = [], q = $("q").value.trim(), c = picked();
  if (q) parts.push(q);
  if ($("set").value) parts.push("s:" + $("set").value);
  if ($("type").value) parts.push("t:" + $("type").value);
  if ($("rarity").value) parts.push("r:" + $("rarity").value);
  if (c.includes("c")) parts.push("c:c");
  else if (c.length) parts.push("c=" + c.join(""));
  return parts.join(" ");
}

// While adding to a deck, only show Commander-legal cards inside the commander's colours
function deckFilter() {
  if (!activeDeck) return "";
  const ci = activeDeck.commander.colorIdentity.join("").toLowerCase();
  return "f:commander " + (ci ? "id<=" + ci : "id:c");
}

function updateSummary() {
  const q = $("q").value.trim();
  const set = $("set").value ? $("set").selectedOptions[0].text : "Any set";
  const type = $("type").value || "Any type";
  const rarity = $("rarity").value || "Any rarity";
  const c = picked(), colour = c.length ? c.map(k => COLOURS[k]).join(" / ") : "Any colour";
  const label = q || (buildQuery() || activeDeck ? "All cards" : "Latest releases");
  $("summary").innerHTML = `<span>“${esc(label)}”</span><span>${esc(set)}</span><i></i><span>${esc(type)}</span><i></i><span>${esc(rarity)}</span><i></i><span>${esc(colour)}</span><i></i>`;
}

const imgOf = (c, size = "normal") => (c.image_uris || (c.card_faces && c.card_faces[0].image_uris) || {})[size] || "";

async function fetchPage(url) {
  if (busy) return; busy = true;
  $("status").textContent = "Searching…";
  try {
    const r = await fetch(url), d = await r.json();
    if (!r.ok) { $("status").textContent = d.details || "No cards found."; $("more").hidden = true; }
    else {
      d.data.forEach(c => found.set(c.id, c));
      $("grid").insertAdjacentHTML("beforeend", d.data.map(c =>
        `<button type="button" class="card" data-id="${esc(c.id)}"><img src="${esc(imgOf(c))}" alt="${esc(c.name)}" loading="lazy"></button>`).join(""));
      next = d.has_more ? d.next_page : null;
      $("more").hidden = !next;
      $("status").textContent = recent ? "Latest releases" : d.total_cards + " cards found";
    }
  } catch { $("status").textContent = "Couldn't reach Scryfall. Check your connection."; }
  busy = false;
}

function run() {
  const user = buildQuery();
  recent = !user && !activeDeck;
  updateSummary();
  $("grid").innerHTML = "";
  if (recent) {
    const today = new Date().toISOString().slice(0, 10);
    fetchPage(SCRY + "/cards/search?order=released&dir=desc&unique=prints&q=" + encodeURIComponent("game:paper date<=" + today));
    return;
  }
  const q = [user, deckFilter()].filter(Boolean).join(" ");
  fetchPage(SCRY + "/cards/search?order=name&q=" + encodeURIComponent(q));
}

$("form").addEventListener("submit", e => { e.preventDefault(); run(); });
["set", "type", "rarity"].forEach(id => $(id).addEventListener("change", run));
document.querySelectorAll(".colours button").forEach(b => b.addEventListener("click", () => {
  b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true");
  run();
}));
$("more").addEventListener("click", () => next && fetchPage(next));

// Banner shown while adding cards to a deck
function renderActive() {
  const b = $("active");
  b.hidden = !activeDeck;
  if (activeDeck) b.innerHTML = `<span>Adding to <b>${esc(activeDeck.name)}</b>. Showing Commander-legal cards in its colours.</span>
    <span><a href="#/deck/${esc(activeDeck.id)}">View deck</a> <button type="button" class="linkbtn" id="done">Done</button></span>`;
}
$("active").addEventListener("click", e => {
  if (e.target.id === "done") { activeDeck = null; renderActive(); run(); }
});

/* ================= Account: bar + login dialog ================= */
function renderAccount() {
  $("who").textContent = session ? session.user.username : "";
  $("auth-btn").textContent = session ? "Log out" : "Log in";
}
$("auth-btn").addEventListener("click", () => {
  if (!session) { openAuth(); return; }
  setSession(null); activeDeck = null; renderActive();
  if (location.hash === "#/" || location.hash === "") run(); else location.hash = "#/";
});

let authMode = "login";
function setMode(m) {
  authMode = m;
  const s = m === "signup";
  $("a-user").hidden = !s; $("a-user").required = s;
  $("a-pass").autocomplete = s ? "new-password" : "current-password";
  $("auth-title").textContent = s ? "Create account" : "Log in";
  $("a-go").textContent = s ? "Create account" : "Log in";
  $("tab-login").setAttribute("aria-pressed", !s);
  $("tab-signup").setAttribute("aria-pressed", s);
  $("a-err").textContent = "";
}
function openAuth(m = "login") { setMode(m); $("auth-dlg").showModal(); }
$("tab-login").onclick = () => setMode("login");
$("tab-signup").onclick = () => setMode("signup");
$("a-cancel").onclick = () => $("auth-dlg").close();
$("auth-form").addEventListener("submit", async e => {
  e.preventDefault(); $("a-err").textContent = "";
  try {
    const body = authMode === "signup"
      ? { username: $("a-user").value, email: $("a-email").value, password: $("a-pass").value }
      : { email: $("a-email").value, password: $("a-pass").value };
    setSession(await api("/auth/" + (authMode === "signup" ? "register" : "login"), { method: "POST", body }));
    $("a-pass").value = ""; $("auth-dlg").close(); route();
  } catch (ex) { $("a-err").textContent = ex.message; }
});

/* ================= Card pop-up ================= */
const bigOf = c => c.image_uris?.large || c.card_faces?.[0]?.image_uris?.large || c.image || "";

// mode "add": a search result (add it to a deck). mode "deck": a card already in the open deck (remove it).
async function openCard(c, mode = "add") {
  $("big").src = bigOf(c); $("big").alt = c.name;
  $("add-msg").textContent = "";
  const box = $("adder"); box.innerHTML = "";
  $("dlg").showModal();

  if (mode === "deck") {
    box.innerHTML = '<button type="button" class="btn ghost" id="rm">Remove one from deck</button>';
    $("rm").onclick = async () => {
      try {
        currentDeck = await api(`/decks/${currentDeck._id}/cards/${c.scryfallId}`, { method: "DELETE" });
        decks = null; $("dlg").close(); renderDeck();
      } catch (ex) { $("add-msg").textContent = ex.message; }
    };
    return;
  }
  if (!session) {
    box.innerHTML = '<button type="button" class="btn" id="need-login">Log in to add to a deck</button>';
    $("need-login").onclick = () => { $("dlg").close(); openAuth(); };
    return;
  }
  let list = [];
  try { list = await loadDecks(); } catch (ex) { $("add-msg").textContent = ex.message; return; }
  if (!list.length) {
    box.innerHTML = '<a class="btn" href="#/decks" id="mk">Create a deck first</a>';
    $("mk").onclick = () => $("dlg").close();
    return;
  }
  box.innerHTML = `<select id="deck-pick" aria-label="Deck">${list.map(d =>
    `<option value="${esc(d._id)}"${activeDeck && activeDeck.id === d._id ? " selected" : ""}>${esc(d.name)}</option>`).join("")}</select>
    <button type="button" class="btn" id="add-btn">Add to deck</button>`;
  $("add-btn").onclick = async () => {
    try {
      const d = await api(`/decks/${$("deck-pick").value}/cards`, { method: "POST", body: { scryfallId: c.id } });
      decks = null; $("add-msg").textContent = `Added to ${d.name}`;
    } catch (ex) { $("add-msg").textContent = ex.message; }
  };
}
$("grid").addEventListener("click", e => {
  const b = e.target.closest(".card"); if (!b) return;
  openCard(found.get(b.dataset.id));
});
$("close").addEventListener("click", () => $("dlg").close());
$("dlg").addEventListener("click", e => { if (e.target === $("dlg")) $("dlg").close(); });

/* ================= My Decks ================= */
async function showDecks() {
  $("decks-status").textContent = "Loading…"; $("deck-list").innerHTML = "";
  try {
    const list = await loadDecks(true);
    $("decks-status").textContent = list.length ? "" : "No decks yet. Create one and choose a commander.";
    $("deck-list").innerHTML = list.map(d => `<a class="deck" href="#/deck/${esc(d._id)}">
      <img src="${esc(d.commander.image)}" alt="${esc(d.commander.name)}">
      <div><b>${esc(d.name)}</b><br>${esc(d.commander.name)}<br>${d.cardCount} / 99 cards</div></a>`).join("");
  } catch (ex) { $("decks-status").textContent = ex.message; }
}

// New deck dialog: pick a commander from Scryfall, then save
let pickedCommander = null;
$("new-deck").addEventListener("click", () => {
  pickedCommander = null; $("new-form").reset();
  $("n-go").disabled = true; $("n-results").innerHTML = ""; $("n-msg").textContent = "";
  $("new-dlg").showModal();
});
async function searchCommanders() {
  const t = $("n-q").value.trim(); if (!t) return;
  $("n-msg").textContent = "Searching…";
  try {
    const r = await fetch(SCRY + "/cards/search?order=name&q=" + encodeURIComponent("is:commander f:commander " + t));
    const d = await r.json();
    if (!r.ok) { $("n-results").innerHTML = ""; $("n-msg").textContent = d.details || "No commanders found."; return; }
    const list = d.data.slice(0, 12);
    list.forEach(c => found.set(c.id, c));
    $("n-msg").textContent = "Pick one:";
    $("n-results").innerHTML = list.map(c =>
      `<button type="button" class="pick" aria-pressed="false" data-id="${esc(c.id)}"><img src="${esc(imgOf(c, "small"))}" alt="${esc(c.name)}"></button>`).join("");
  } catch { $("n-msg").textContent = "Couldn't reach Scryfall."; }
}
$("n-search").addEventListener("click", searchCommanders);
$("n-q").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); searchCommanders(); } });
$("n-results").addEventListener("click", e => {
  const b = e.target.closest(".pick"); if (!b) return;
  pickedCommander = b.dataset.id;
  document.querySelectorAll(".pick").forEach(x => x.setAttribute("aria-pressed", x === b));
  $("n-go").disabled = false;
  $("n-msg").textContent = "Commander: " + found.get(pickedCommander).name;
});
$("n-cancel").onclick = () => $("new-dlg").close();
$("new-form").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const d = await api("/decks", { method: "POST", body: { name: $("n-name").value, commanderId: pickedCommander } });
    decks = null; $("new-dlg").close(); location.hash = "#/deck/" + d._id;
  } catch (ex) { $("n-msg").textContent = ex.message; }
});

/* ================= One deck ================= */
const GROUPS = ["Creature", "Planeswalker", "Instant", "Sorcery", "Artifact", "Enchantment", "Land", "Other"];
const groupOf = t => ["Land", "Creature", "Planeswalker", "Instant", "Sorcery", "Artifact", "Enchantment"].find(k => t.includes(k)) || "Other";

async function showDeck(id) {
  $("deck-head").innerHTML = ""; $("deck-body").innerHTML = '<p class="msg">Loading…</p>';
  try { currentDeck = await api("/decks/" + id); renderDeck(); }
  catch (ex) { $("deck-body").innerHTML = `<p class="msg err">${esc(ex.message)}</p>`; }
}

function renderDeck() {
  const d = currentDeck, n = d.cards.reduce((s, c) => s + c.quantity, 0);
  $("deck-head").innerHTML = `<img src="${esc(d.commander.image)}" alt="${esc(d.commander.name)}">
    <div class="dinfo">
      <h1>${esc(d.name)}</h1>
      <p>Commander: ${esc(d.commander.name)}</p>
      <p>Colour identity: ${d.commander.colorIdentity.length ? d.commander.colorIdentity.join(" ") : "Colourless"}</p>
      <p><b>${n}</b> / 99 cards plus your commander</p>
      <div class="row">
        <button type="button" class="btn" data-act="add">Add cards</button>
        <button type="button" class="btn ghost" data-act="rename">Rename</button>
        <button type="button" class="btn ghost" data-act="export">Copy list</button>
        <button type="button" class="btn ghost" data-act="delete">Delete deck</button>
      </div>
      <p class="msg" id="deck-msg" role="status"></p>
    </div>`;
  const groups = {};
  d.cards.forEach(c => (groups[groupOf(c.typeLine)] ||= []).push(c));
  $("deck-body").innerHTML = n === 0
    ? '<p class="msg">No cards yet. Press Add cards to start searching.</p>'
    : GROUPS.filter(k => groups[k]).map(k => {
        const list = groups[k].sort((a, b) => a.name.localeCompare(b.name));
        return `<section class="group"><h2>${k} (${list.reduce((s, c) => s + c.quantity, 0)})</h2><div class="grid">${list.map(c =>
          `<button type="button" class="card slot" data-cid="${esc(c.scryfallId)}"><img src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy">${c.quantity > 1 ? `<span class="q">×${c.quantity}</span>` : ""}</button>`).join("")}</div></section>`;
      }).join("");
}

$("deck-head").addEventListener("click", async e => {
  const a = e.target.dataset.act; if (!a) return;
  const d = currentDeck, msg = $("deck-msg");
  if (a === "add") {
    activeDeck = { id: d._id, name: d.name, commander: d.commander };
    renderActive(); location.hash = "#/"; run();
  }
  if (a === "rename") {
    const name = prompt("Deck name", d.name); if (!name) return;
    try { currentDeck = await api("/decks/" + d._id, { method: "PUT", body: { name } }); decks = null; if (activeDeck && activeDeck.id === d._id) { activeDeck.name = currentDeck.name; renderActive(); } renderDeck(); }
    catch (ex) { msg.textContent = ex.message; }
  }
  if (a === "export") {
    const text = `1 ${d.commander.name}\n` + d.cards.map(c => `${c.quantity} ${c.name}`).join("\n");
    try { await navigator.clipboard.writeText(text); msg.textContent = "Copied. Paste it into a deck site's import box."; }
    catch { msg.textContent = "Couldn't copy. Your browser blocked clipboard access."; }
  }
  if (a === "delete") {
    if (!confirm(`Delete “${d.name}”? This can't be undone.`)) return;
    try {
      await api("/decks/" + d._id, { method: "DELETE" }); decks = null;
      if (activeDeck && activeDeck.id === d._id) { activeDeck = null; renderActive(); }
      location.hash = "#/decks";
    } catch (ex) { msg.textContent = ex.message; }
  }
});
$("deck-body").addEventListener("click", e => {
  const b = e.target.closest(".slot"); if (!b) return;
  const c = currentDeck.cards.find(x => x.scryfallId === b.dataset.cid);
  if (c) openCard(c, "deck");
});

/* ================= Router ================= */
function setView(v) {
  ["search", "decks", "deck"].forEach(n => { $("view-" + n).hidden = n !== v; });
  $("nav-search").toggleAttribute("aria-current", v === "search");
  $("nav-decks").toggleAttribute("aria-current", v !== "search");
}
async function route() {
  const [p, id] = location.hash.replace(/^#\/?/, "").split("/");
  if ((p === "decks" || p === "deck") && !session) { setView("search"); location.hash = "#/"; openAuth(); return; }
  if (p === "decks") { setView("decks"); await showDecks(); }
  else if (p === "deck") { setView("deck"); await showDeck(id); }
  else setView("search");
}
addEventListener("hashchange", route);

renderAccount();
renderActive();
loadSets();
run();
route();
