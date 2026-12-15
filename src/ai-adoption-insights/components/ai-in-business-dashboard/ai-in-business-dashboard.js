/*
 * AI in Australian Business dashboard (Route A, real survey).
 *
 * Progressive enhancement over the server-rendered fallback in the Twig template. Reads one
 * aggregated, suppressed JSON file (tools/build_dashboard_data.py) that holds answer counts per
 * question, for all organisations and for one business group at a time. The counts are weighted and
 * scaled to n, the number who answered, so count / n is the weighted share. Counts rather than
 * percentages, so either percentage method comes from the same file. Runs as a Drupal behaviour
 * on the real site and on DOMContentLoaded in the demo.
 */
(function () {
  "use strict";

  const C = () => window.AATCharts;
  const h = (...a) => C().h(...a);

  const MAX_COMPARE = 4;
  // A ticked category keeps its slot until it is unticked, so its colour never changes under it.
  const SLOTS = ["var(--aat-s1)", "var(--aat-s2)", "var(--aat-s3)", "var(--aat-s4)"];
  const ALL_COLOR = "var(--aib-all)";
  const CAUTION = "May be insufficient data. Interpret with care.";
  const HIDDEN = "Not shown, to protect small groups";
  const NO_RESULTS = "No results";
  // 20 x 20 line icons. Each status carries its own icon and words, so colour is never the only signal.
  const ICONS = {
    ok: ["M3 4h14l-5.5 6.5V16l-3 1.5v-7z"],
    caution: ["M10 3l8 14H2z", "M10 8.5v3.5", "M10 14.5v.01"],
    none: ["M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15z", "M4.7 4.7l10.6 10.6"],
  };
  const METHODS = {
    answers: { label: "Share of all answers", of: "of all answers", said: "each answer's share of all answers given" },
    organisations: { label: "% of organisations", of: "of organisations", said: "the % of organisations that chose each answer" },
  };
  const HASH_PCT = { org: "organisations", answers: "answers" };
  // A hash change that sets none of these (a skip link, say) leaves the dashboard as it is.
  const HASH_KEYS = ["view", "wave", "filter", "by", "groups", "pct"];
  const INSTRUCTIONS = { "Select up to three": "Up to 3 answers", "Select all that apply": "Any number of answers" };
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  // What each group of respondents is asked, for "How we collect the data". Keyed by data.bases id.
  const BASE_TOPICS = {
    all: "the headline question on whether AI is in use",
    users: "the questions on how AI is used, how mature that use is, the value it delivers and the concerns it raises",
    nonusers: "the questions on why their organisation is not adopting AI",
    governance: "the responsible AI and governance questions",
    procurement: "the investment and procurement questions",
  };

  const lcFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
  // Own keys only: a shared link with by=constructor or pct=__proto__ must not match an inherited property.
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const listText = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
  const longDate = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
  const one = (v) => (v == null ? "" : v.toFixed(1));
  const whole = (v) => (v == null ? "" : Math.round(v) + "%");
  const int = (v) => C().fmt.int(v);
  // Non-breaking spaces, so "n = 488" never wraps across lines.
  const nText = (v) => "n = " + int(v);

  function icon(parent, kind) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("class", "aib-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    ICONS[kind].forEach((d) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); svg.appendChild(p); });
    parent.appendChild(svg);
    return svg;
  }

  function init(root) {
    if (root.dataset.aibReady) return;
    root.dataset.aibReady = "1";
    // A live region before the text changes, so a load failure is announced (WCAG 4.1.3).
    const status = root.querySelector(".aib__status");
    if (status) status.setAttribute("role", "status");
    fetch(root.dataset.src, { credentials: "same-origin" })
      .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then((data) => new Dashboard(root, data))
      .catch((err) => {
        root.classList.remove("is-live");
        root.classList.add("is-error");
        root.querySelectorAll(":scope > :not(.aib__fallback)").forEach((n) => n.remove());
        const msg = root.querySelector(".aib__status") || h("p", "aib__status", root);
        msg.setAttribute("role", "status");
        msg.textContent = "The dashboard could not load its data. Refresh the page to try again.";
        console.error("ai-in-business-dashboard:", err);
      });
  }

  class Dashboard {
    constructor(root, data) {
      this.root = root;
      // Minimal: the host page carries the method, so leave out tab introductions and "About this data".
      this.minimal = root.dataset.variant === "minimal";
      this.sync = root.dataset.syncUrl === "true";
      this.D = data;
      this.M = data.meta;
      this.tabs = data.tabs;
      this.allLabel = (data.bases && data.bases.all) || "All organisations";
      this.dims = {};
      data.dimensions.forEach((d) => { this.dims[d.id] = Object.assign({}, d, { names: new Map(d.values) }); });
      this.waves = this.M.waves.filter((w) => data.tables[w.id]);
      if (!this.waves.length) throw new Error("no wave in the data file has tables");
      this.state = this.defaults();
      this.readHash();
      this.build();
      this.render();
      if (this.sync) {
        // Lets a reader (or a demo) change the view by editing the address. replaceState never fires this.
        const onHash = () => {
          if (!this.root.isConnected) { window.removeEventListener("hashchange", onHash); return; }
          const p = new URLSearchParams(location.hash.slice(1));
          if (!HASH_KEYS.some((k) => p.has(k))) return;
          this.state = this.defaults();
          this.readHash();
          this.render();
        };
        window.addEventListener("hashchange", onHash);
      }
    }

    /* ---------- state ---------- */

    defaults() {
      const pct = [this.root.dataset.percentBase, this.M.percent_base].find((p) => p && has(METHODS, p)) || "answers";
      const view = this.tabs.some((t) => t.id === this.root.dataset.view) ? this.root.dataset.view : this.tabs[0].id;
      const latest = this.waves.some((w) => w.id === this.M.latest_wave) ? this.M.latest_wave : this.waves[this.waves.length - 1].id;
      return { wave: latest, tab: view, filters: {}, by: "", slots: Array(MAX_COMPARE).fill(null), pct };
    }

    // Every value is checked against the data; anything unknown is ignored.
    readHash() {
      if (!this.sync) return;
      const p = new URLSearchParams(location.hash.slice(1));
      const st = this.state;
      if (this.tabs.some((t) => t.id === p.get("view"))) st.tab = p.get("view");
      if (this.waves.some((w) => w.id === p.get("wave"))) st.wave = p.get("wave");
      if (p.has("pct") && has(HASH_PCT, p.get("pct"))) st.pct = HASH_PCT[p.get("pct")];
      (p.get("filter") || "").split(",").forEach((pair) => {
        const [d, v] = pair.split(":");
        if (d && has(this.dims, d) && this.dims[d].names.has(v)) st.filters[d] = v;
      });
      const by = p.get("by");
      if (by && has(this.dims, by) && !has(st.filters, by)) {
        st.by = by;
        // Position in the list is the colour slot, so a shared link shows each category in the same colour.
        const seen = new Set();
        const ids = (p.get("groups") || "").split(",").slice(0, MAX_COMPARE).map((id) => {
          if (!this.dims[by].names.has(id) || seen.has(id)) return null;
          seen.add(id);
          return id;
        });
        st.slots = ids.concat(Array(MAX_COMPARE - ids.length).fill(null));
      }
    }

    writeHash() {
      if (!this.sync) return;
      const st = this.state;
      const p = [["view", st.tab]];
      if (this.waves.length > 1) p.push(["wave", st.wave]);
      const f = this.pairs().map(([d, v]) => d + ":" + v).join(",");
      if (f) p.push(["filter", f]);
      // An empty entry keeps a freed slot, so the categories after it keep their colours on reload.
      if (st.by) p.push(["by", st.by], ["groups", st.slots.map((id) => id || "").join(",").replace(/,+$/, "")]);
      p.push(["pct", st.pct === "organisations" ? "org" : "answers"]);
      // Commas left readable: ids are plain words, so the address stays easy to share and edit.
      history.replaceState(null, "", "#" + p.map(([k, v]) => k + "=" + encodeURIComponent(v).replace(/%2C/g, ",").replace(/%3A/g, ":")).join("&"));
    }

    set(patch, announce) {
      Object.assign(this.state, patch);
      this.writeHash();
      this.render();
      if (announce) this.announce();
    }

    /* ---------- data helpers ---------- */

    wave() { return this.waves.find((w) => w.id === this.state.wave); }
    table(qid) { return this.D.tables[this.state.wave][qid]; }
    ticked() { return this.state.slots.map((id, slot) => (id ? { id, slot } : null)).filter(Boolean); }
    method(q) { return q.multi ? this.state.pct : "organisations"; }

    pct(q, cell, i) {
      if (!cell) return null;
      const base = this.method(q) === "answers" ? cell.counts.reduce((a, b) => a + b, 0) : cell.n;
      return base ? (cell.counts[i] / base) * 100 : null;
    }

    entry(label, color, cell) {
      const hidden = !cell || cell.n < this.M.min_n;
      return { label, color, cell: hidden ? null : cell, n: hidden ? null : cell.n, hidden, caution: !hidden && cell.n < this.M.caution_n };
    }

    // Active filters as [dimension, value] in the data file's dimension order, which is the order of a combo key.
    pairs(extra) {
      const f = Object.assign({}, this.state.filters, extra || {});
      return this.D.dimensions.filter((d) => has(f, d.id)).map((d) => [d.id, f[d.id]]);
    }

    filterLabel(pairs) { return (pairs || this.pairs()).map(([d, v]) => this.dims[d].names.get(v)).join(" · "); }

    // One group, two or more groups combined, or everyone. A combination missing from the file had under 10.
    cellAt(qid, pairs) {
      const t = this.table(qid);
      if (!pairs.length) return t.all;
      if (pairs.length === 1) return t[pairs[0][0]] ? t[pairs[0][0]][pairs[0][1]] : null;
      return (t.combos && t.combos[pairs.map(([d, v]) => d + "=" + v).join("|")]) || null;
    }

    // Size of a filtered group: the headline question is asked of everyone, so its n is everyone who answered.
    groupCell(pairs) { return this.entry("", null, this.cellAt(this.D.overview.headline.question, pairs)); }

    // Groups one filter wider than the current one that have enough responses to show.
    broader(pairs) {
      return pairs.map(([dim]) => pairs.filter(([d]) => d !== dim))
        .filter((rest) => rest.length)
        .map((rest) => ({ rest, g: this.groupCell(rest) }))
        .filter(({ g }) => !g.hidden)
        .sort((a, b) => b.g.n - a.g.n);
    }

    setFilters(filters) {
      this.set({ filters }, true);
      // The button that was clicked is gone, so continue from the results.
      this.panel.focus({ preventScroll: true });
    }

    // All organisations first, then the filtered group or, when comparing, each ticked category within the filter.
    series(qid) {
      const out = [this.entry(this.allLabel, ALL_COLOR, this.table(qid).all)];
      const by = this.state.by;
      const filtered = this.pairs().length > 0;
      const prefix = filtered ? this.filterLabel() + " · " : "";
      if (by && this.ticked().length) {
        this.ticked().forEach(({ id, slot }) => out.push(this.entry(prefix + this.dims[by].names.get(id), SLOTS[slot], this.cellAt(qid, this.pairs({ [by]: id })))));
      } else if (filtered) {
        out.push(this.entry(this.filterLabel(), SLOTS[0], this.cellAt(qid, this.pairs())));
      }
      return out;
    }

    rowsFor(q, series, idx) {
      return idx.map((i) => ({ label: q.options[i], values: series.map((s) => this.pct(q, s.cell, i)) }));
    }

    // First line of a CSV. A card's file holds one question, so it names the question, who was asked and
    // what its figures are; read on its own, a share of answers could otherwise pass for a % of organisations.
    notice(q) {
      const w = this.wave();
      const dates = w.fieldwork ? ` (fieldwork ${longDate(w.fieldwork[0])} to ${longDate(w.fieldwork[1])})` : "";
      const f = this.filterLabel();
      const weighting = this.M.weighted ? `${this.M.weighting} n is the number of responses, before weighting.` : "Unweighted.";
      const head = `${this.M.title}, ${w.label}${dates}. ${weighting}${f ? ` Filtered to ${f.replace(/ · /g, ", ")}.` : ""}`;
      if (!q) return `${head} Questions that allow more than one answer: ${lcFirst(METHODS[this.state.pct].label)}.`;
      const text = /[?.]$/.test(q.text) ? q.text : q.text + ".";
      return `${head} Q${q.id}: ${text} Asked of ${lcFirst(this.D.bases[q.base] || q.base)}. Figures show ${METHODS[this.method(q)].said}.`;
    }

    /* ---------- layout ---------- */

    build() {
      const root = this.root;
      root.replaceChildren();
      root.classList.add("aib", "aat-tokens", "is-live");
      this.uid = root.id || "aib-" + Math.random().toString(36).slice(2, 8);
      // Headings below are h3 and h4, so give them an h2 parent without adding visible text.
      h("h2", "aatc-sr", root, root.getAttribute("aria-label") || "AI in Australian Business dashboard");

      // The headline never changes with the comparison, so it comes first and the filters sit directly above
      // the tabs and charts they change. A long list of check boxes would otherwise push it off a phone screen.
      this.hero = h("section", "aib__hero", root);
      this.hero.setAttribute("aria-label", "Headline figure");

      const bar = h("div", "aib__toolbar", root);
      const filters = h("div", "aib__filters", bar);
      if (this.waves.length > 1) {
        const wField = h("label", "aib__field", filters);
        h("span", "aib__field-label", wField, "Wave");
        this.wSelect = h("select", "aib__select", wField);
        this.waves.slice().reverse().forEach((w) => { h("option", null, this.wSelect, w.label).value = w.id; });
        this.wSelect.addEventListener("change", () => this.set({ wave: this.wSelect.value }));
      }
      // One picker per group type; together they narrow the results to organisations that match all of them.
      this.fSelects = {};
      this.fChoices = {};
      this.D.dimensions.forEach((d) => {
        const field = h("label", "aib__field", filters);
        h("span", "aib__field-label", field, d.label);
        const sel = h("select", "aib__select", field);
        h("option", null, sel, "All").value = "";
        this.fChoices[d.id] = d.values.map(([id, label]) => { const o = h("option", null, sel, label); o.value = id; return { o, id, label }; });
        sel.addEventListener("change", () => {
          const fl = Object.assign({}, this.state.filters);
          if (sel.value) fl[d.id] = sel.value; else delete fl[d.id];
          // A group type can't be compared and filtered at once.
          const patch = { filters: fl };
          if (this.state.by === d.id && sel.value) Object.assign(patch, { by: "", slots: Array(MAX_COMPARE).fill(null) });
          this.set(patch, true);
        });
        this.fSelects[d.id] = sel;
      });
      const cField = h("label", "aib__field", filters);
      h("span", "aib__field-label", cField, "Compare by");
      this.cSelect = h("select", "aib__select aib__select--compare", cField);
      h("option", null, this.cSelect, "None").value = "";
      this.D.dimensions.forEach((d) => { h("option", null, this.cSelect, d.label).value = d.id; });
      this.cSelect.addEventListener("change", () => this.set({ by: this.cSelect.value, slots: Array(MAX_COMPARE).fill(null) }, true));
      this.reset = h("button", "aib__reset", filters, "Reset");
      this.reset.type = "button";
      this.reset.addEventListener("click", () => {
        this.set({ filters: {}, by: "", slots: Array(MAX_COMPARE).fill(null), wave: this.defaults().wave }, true);
        this.fSelects[this.D.dimensions[0].id].focus();
      });
      // How many responses the filters leave, right where the filters are changed.
      this.match = h("div", "aib-match", bar);
      this.match.hidden = true;
      this.compareBox = h("div", "aib__compare-wrap", bar);
      this.live = h("p", "aatc-sr", bar);
      this.live.setAttribute("role", "status");

      const tablist = h("div", "aib__tabs", root);
      tablist.setAttribute("role", "tablist");
      tablist.setAttribute("aria-label", "Dashboard views");
      this.tabButtons = this.tabs.map((t, i) => {
        const b = h("button", "aib__tab", tablist, t.label);
        b.type = "button";
        b.id = `${this.uid}-tab-${t.id}`;
        b.setAttribute("role", "tab");
        b.setAttribute("aria-controls", `${this.uid}-panel`);
        b.addEventListener("click", () => this.set({ tab: t.id }));
        b.addEventListener("keydown", (ev) => {
          const dir = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
          if (ev.key === "Home" || ev.key === "End" || dir) {
            ev.preventDefault();
            const n = this.tabs.length;
            const next = ev.key === "Home" ? 0 : ev.key === "End" ? n - 1 : (i + dir + n) % n;
            this.tabButtons[next].focus();
            this.set({ tab: this.tabs[next].id });
          }
        });
        return b;
      });

      this.panel = h("div", "aib__panel", root);
      this.panel.id = `${this.uid}-panel`;
      this.panel.setAttribute("role", "tabpanel");
      this.panel.tabIndex = 0;

      if (!this.minimal) this.buildAbout();
    }

    // Rebuilt only when the group type changes, so focus stays on a check box while it is ticked.
    buildChecks() {
      const by = this.state.by;
      this.builtBy = by;
      this.checks = [];
      this.compareBox.replaceChildren();
      this.compareBox.hidden = !by;
      if (!by) return;
      const dim = this.dims[by];
      const fs = h("fieldset", "aib__compare", this.compareBox);
      h("legend", "aib__field-label", fs, `${dim.label}: choose up to ${MAX_COMPARE} to compare`);
      const grid = h("div", "aib__checks", fs);
      this.limit = h("p", "aib__limit", fs, `You can compare up to ${MAX_COMPARE} at a time. Untick one to choose another.`);
      this.limit.id = `${this.uid}-limit`;
      dim.values.forEach(([id, label]) => {
        const lab = h("label", "aib__check", grid);
        const cb = h("input", null, lab);
        cb.type = "checkbox";
        cb.value = id;
        h("span", "aib__check-text", lab, label);
        const sw = h("span", "aib__swatch", lab);
        sw.setAttribute("aria-hidden", "true");
        cb.addEventListener("change", () => this.toggle(id, cb.checked));
        this.checks.push({ id, cb, lab, sw });
      });
    }

    syncChecks() {
      if (this.builtBy !== this.state.by || !this.checks) this.buildChecks();
      if (!this.state.by) return;
      const slots = this.state.slots;
      const full = slots.every(Boolean);
      this.checks.forEach(({ id, cb, lab, sw }) => {
        const slot = slots.indexOf(id);
        cb.checked = slot >= 0;
        cb.disabled = full && slot < 0;
        if (cb.disabled) cb.setAttribute("aria-describedby", this.limit.id);
        else cb.removeAttribute("aria-describedby");
        lab.classList.toggle("is-disabled", cb.disabled);
        sw.hidden = slot < 0;
        if (slot >= 0) sw.style.setProperty("--c", SLOTS[slot]);
      });
      this.limit.hidden = !full;
    }

    toggle(id, on) {
      const slots = this.state.slots.slice();
      const at = slots.indexOf(id);
      if (on && at < 0) {
        const free = slots.indexOf(null);
        if (free < 0) { this.syncChecks(); return; }
        slots[free] = id;
      } else if (!on && at >= 0) {
        slots[at] = null;
      }
      this.set({ slots }, true);
    }

    announce() {
      const names = this.ticked().map(({ id }) => this.dims[this.state.by].names.get(id));
      const f = this.filterLabel();
      const within = f ? ` within ${f.replace(/ · /g, ", ")}` : "";
      let msg = names.length ? `Comparing ${lcFirst(this.allLabel)} with ${listText(names)}${within}.`
        : f ? `Showing ${f.replace(/ · /g, ", ")} beside ${lcFirst(this.allLabel)}.` : `Showing ${lcFirst(this.allLabel)}.`;
      const m = this.matchText();
      if (m) msg += " " + [m[0], this.group.caution ? CAUTION : "", m[1]].filter(Boolean).join(" ");
      // Disabled boxes are skipped by Tab, so a keyboard user would never reach the visible limit message.
      if (this.state.by && this.state.slots.every(Boolean)) msg += ` You can compare up to ${MAX_COMPARE} at a time.`;
      this.live.textContent = msg;
    }

    render() {
      const st = this.state;
      if (this.wSelect) this.wSelect.value = st.wave;
      this.D.dimensions.forEach((d) => { this.fSelects[d.id].value = st.filters[d.id] || ""; });
      [...this.cSelect.options].forEach((o) => { o.disabled = !!o.value && has(st.filters, o.value); });
      this.cSelect.value = st.by;
      this.reset.hidden = !st.by && !this.pairs().length && st.wave === this.defaults().wave;
      this.syncChecks();
      const pairs = this.pairs();
      this.group = pairs.length ? this.groupCell(pairs) : null;
      this.emptyCards = 0;
      // Mark the choices that would leave too few responses, so a visitor can see it before choosing.
      this.D.dimensions.forEach((d) => {
        // The chosen value is left as it is: the status line already speaks for it, and on its own it may have plenty.
        this.fChoices[d.id].forEach(({ o, id, label }) => {
          const none = st.filters[d.id] !== id && this.groupCell(this.pairs({ [d.id]: id })).hidden;
          o.textContent = none ? `${label} (${lcFirst(NO_RESULTS)})` : label;
        });
      });
      this.tabButtons.forEach((b, i) => {
        const on = this.tabs[i].id === st.tab;
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
        if (on) this.panel.setAttribute("aria-labelledby", b.id);
      });
      this.cards = 0;
      this.renderHero();
      this.panel.replaceChildren();
      const tab = this.tabs.find((t) => t.id === st.tab);
      const head = h("div", "aib__panel-head", this.panel);
      if (!this.minimal && tab.lead) h("p", "aib__intro", head, tab.lead);
      if (this.group && this.group.hidden) {
        // Charts for everyone in place of the group's would look like the group's results, so show none.
        this.renderEmpty();
      } else {
        const all = h("button", "aib__csv aib__csv--page", head, "Download all data on this page (CSV)");
        all.type = "button";
        all.addEventListener("click", () => this.exportPage(tab));
        if (tab.id === "overview") this.renderOverview();
        else this.renderQuestions(tab);
      }
      this.renderMatch();
      if (this.waveNote) this.waveNote.textContent = this.waveText();
      if (this.methodNote) this.methodNote.textContent = this.methodText();
    }

    /* ---------- filtered group status ---------- */

    // The line under the filters, which is also read out after each change: [bold lead, the rest].
    matchText() {
      const g = this.group;
      if (!g) return null;
      if (g.hidden) return [`${NO_RESULTS}.`, `Fewer than ${this.M.min_n} responses match these filters.`];
      // The hero carries the full caution wording for a small group, so it isn't repeated here.
      const parts = [g.caution ? `Only ${int(g.n)} responses match these filters.` : `${int(g.n)} responses match these filters.`];
      const k = this.emptyCards;
      if (k) parts.push(`${k} ${k === 1 ? "chart" : "charts"} on this tab ${k === 1 ? "has" : "have"} too few responses to show.`);
      return [parts[0], parts.slice(1).join(" ")];
    }

    renderMatch() {
      const m = this.match;
      const text = this.matchText();
      m.replaceChildren();
      m.hidden = !text;
      if (!text) return;
      const kind = this.group.hidden ? "none" : this.group.caution || this.emptyCards ? "caution" : "ok";
      m.className = `aib-match aib-match--${kind}`;
      icon(m, kind);
      const p = h("p", "aib-match__text", m);
      h("strong", null, p, text[0]);
      if (text[1]) p.append(" " + text[1]);
    }

    // In place of the tab's charts when the filtered group as a whole is too small to show.
    renderEmpty() {
      const pairs = this.pairs();
      const wider = this.broader(pairs);
      const box = h("section", "aib-empty aib-empty--page", this.panel);
      icon(h("span", "aib-empty__badge", box), "none");
      const title = h("h3", "aib-empty__title", box, `${NO_RESULTS} for ${this.filterLabel(pairs)}`);
      title.id = `${this.uid}-empty`;
      box.setAttribute("aria-labelledby", title.id);
      h("p", "aib-empty__text", box, `Results for groups of fewer than ${this.M.min_n} responses are hidden so that no organisation can be identified.`);
      if (wider.length) h("p", "aib-empty__lead", box, "Try a broader group:");
      const actions = h("div", "aib-empty__actions", box);
      wider.forEach(({ rest, g }) => {
        const b = h("button", "aib-empty__option", actions);
        b.type = "button";
        h("span", "aib-empty__option-label", b, this.filterLabel(rest));
        h("span", "aib-empty__option-n", b, `${int(g.n)} responses`);
        b.addEventListener("click", () => this.setFilters(Object.fromEntries(rest)));
      });
      const clear = h("button", "aib-empty__clear", actions, "Clear all filters");
      clear.type = "button";
      clear.addEventListener("click", () => this.setFilters({}));
    }

    // In a card, when every group beside All organisations is too small for this question.
    emptyChart(host, series) {
      this.emptyCards++;
      const names = series.slice(1).map((s) => s.label);
      const box = h("div", "aib-empty aib-empty--card", host);
      icon(h("span", "aib-empty__badge", box), "none");
      const t = h("div", "aib-empty__body", box);
      h("p", "aib-empty__title", t, `${NO_RESULTS} for ${listText(names)}`);
      h("p", "aib-empty__text", t, `Fewer than ${this.M.min_n} ${names.length > 1 ? "from each group" : "from this group"} answered this question.`);
    }

    card(parent, title, level, cls) {
      const art = h("article", "aib-card" + (cls ? " " + cls : ""), parent);
      const head = h("header", "aib-card__head", art);
      const titleId = `${this.uid}-card-${++this.cards}`;
      const titleEl = h(level, "aib-card__title", head, title);
      titleEl.id = titleId;
      const body = h("div", "aib-card__body", art);
      const foot = h("footer", "aib-card__foot", art);
      return { art, head, body, foot, titleId, titleEl };
    }

    subtitle(card, q, series) {
      const all = series[0];
      const base = this.D.bases[q.base] || q.base;
      const parts = [`Asked of ${lcFirst(base)}`, q.instruction ? INSTRUCTIONS[q.instruction] || q.instruction : null, METHODS[this.method(q)].label];
      // When comparing, each group's n is in the legend instead.
      if (series.length === 1 && all.n != null) parts.push(nText(all.n));
      h("p", "aib-card__sub", card.head, parts.filter(Boolean).join(" · "));
      if (series.length === 1 && all.caution) h("p", "aib-caution", card.head, `Based on ${int(all.n)} responses. ${CAUTION}`);
    }

    chart(host, q, rows, series) {
      const of = METHODS[this.method(q)].of;
      if (series.length === 1) {
        const s = series[0];
        if (s.hidden) { h("p", "aib-card__note", host, HIDDEN + "."); return; }
        C().barList(host, { rows: rows.map((r) => ({ label: r.label, value: r.values[0], n: s.n })), color: s.color, valueLabel: of });
        return;
      }
      // All organisations' bars on their own would read as the chosen group's results.
      if (series.slice(1).every((s) => s.hidden)) { this.emptyChart(host, series); return; }
      C().groupedBars(host, {
        series: series.map((s) => ({
          label: s.label, color: s.color, n: s.n, hidden: s.hidden, caution: s.caution,
          legendLabel: `${s.label} (${nText(s.n)})${s.caution ? " *" : ""}`,
        })),
        rows,
        valueLabel: of,
        hiddenNote: HIDDEN,
        cautionNote: CAUTION,
      });
    }

    tableAndCsv(card, q, rows, series, filename) {
      const columns = ["Answer"].concat(series.map((s) => `${s.label} (%)`));
      const cell = (s, v) => (s.hidden ? "Not shown" : one(v));
      const body = rows.map((r) => [r.label].concat(series.map((s, k) => cell(s, r.values[k]))));
      const caption = [`${q.text} (${METHODS[this.method(q)].label}, ${this.wave().label})`];
      if (series.some((s) => s.caution)) caption.push(`* ${CAUTION}`);
      if (series.some((s) => s.hidden)) caption.push(`${HIDDEN}.`);
      const table = body.concat([["Number who answered (n)"].concat(series.map((s) => (s.hidden ? "Not shown" : int(s.n))))]);
      const tableCols = ["Answer"].concat(series.map((s) => `${s.label} (%)${s.caution ? " *" : ""}`));
      // Each card has the same two controls, so both are described by the card's title (WCAG 2.4.6).
      C().dataTable(card.foot, { caption: caption.join(" "), columns: tableCols, rows: table }).querySelector("summary").setAttribute("aria-describedby", card.titleId);
      const csv = body.concat([
        ["Number who answered (n)"].concat(series.map((s) => (s.hidden ? "" : String(s.n)))),
        ["Note"].concat(series.map((s) => (s.hidden ? HIDDEN : s.caution ? CAUTION : ""))),
      ]);
      const btn = h("button", "aib__csv", card.foot, "Download CSV");
      btn.type = "button";
      btn.setAttribute("aria-describedby", card.titleId);
      btn.addEventListener("click", () => C().downloadCSV(filename, columns, csv, this.notice(q)));
    }

    fileName(part) {
      const f = this.pairs().map(([, v]) => v).join("-");
      return `ai-in-business-${this.state.wave}-${part}${f ? "-" + f : ""}${this.state.by ? "-by-" + this.state.by : ""}.csv`;
    }

    /* ---------- hero ---------- */

    renderHero() {
      const hl = this.D.overview.headline;
      const q = this.D.questions[hl.question];
      // The headline follows the filters, so it describes the same organisations as the charts below it.
      const pairs = this.pairs();
      const s = this.entry(pairs.length ? this.filterLabel() : this.allLabel, null, this.cellAt(hl.question, pairs));
      const t = s.cell;
      const share = (labels) => (labels.reduce((a, l) => a + t.counts[q.options.indexOf(l)], 0) / t.n) * 100;
      this.hero.replaceChildren();
      const main = h("div", "aib__hero-main", this.hero);
      h("p", "aib__eyebrow", main, `${s.label} · ${this.wave().label}`);
      if (s.hidden) {
        // The reason and the ways forward sit beside the filters and in the panel, where the visitor is looking.
        h("span", "aib__hero-value aib__hero-value--none", h("p", "aib__hero-figure", main), NO_RESULTS);
        return;
      }
      if (s.caution) {
        const c = h("p", "aib__hero-caution", main);
        icon(c, "caution");
        c.append(`Based on ${int(t.n)} responses. ${CAUTION}`);
      }
      const big = h("p", "aib__hero-figure", main);
      h("span", "aib__hero-value", big, whole(share(hl.using)));
      h("span", "aib__hero-caption", big, " of organisations are using AI");
      const stats = h("ul", "aib__hero-stats", this.hero);
      [[hl.planning, "plan to within 12 months"], [hl.none, "have no current plans"]].forEach(([labels, text]) => {
        const li = h("li", null, stats);
        h("span", "aib__hero-stat", li, whole(share(labels)));
        h("span", null, li, " " + text);
      });
      h("p", "aib__hero-note", this.hero, `${q.text} · ${nText(t.n)}`);
    }

    /* ---------- overview ---------- */

    renderOverview() {
      const grid = h("div", "aib__grid", this.panel);
      this.D.overview.insights.forEach((ins) => this.insightCard(grid, ins));
    }

    insightCard(parent, ins) {
      const q = this.D.questions[ins.question];
      const series = this.series(ins.question);
      const all = series[0];
      let idx;
      if (ins.option) {
        idx = [q.options.indexOf(ins.option)];
      } else {
        // Catch-all answers (Don't know, Other and so on) are listed last and never make a top 3.
        const keep = q.options.length - (q.tail || 0);
        idx = q.options.map((o, i) => i).filter((i) => i < keep);
        idx.sort((a, b) => all.cell.counts[b] - all.cell.counts[a] || a - b);
        idx = idx.slice(0, ins.top);
      }
      const rows = this.rowsFor(q, series, idx);
      // With filters on (and no comparison), the figures in the heading are the filtered group's, as in the hero.
      const at = this.pairs().length && !(this.state.by && this.ticked().length) ? 1 : 0;
      const focus = series[at];
      let title = ins.lead;
      let ownShare = false;
      if (ins.lead_template) {
        const own = at ? this.cellAt(ins.share_from.question, this.pairs()) : null;
        ownShare = !!(own && own.n >= this.M.min_n);
        const src = ownShare ? own : this.table(ins.share_from.question).all;
        const sq = this.D.questions[ins.share_from.question];
        const n = ins.share_from.options.reduce((a, l) => a + src.counts[sq.options.indexOf(l)], 0);
        title = ins.lead_template.replace("{share}", whole((n / src.n) * 100));
      }
      const card = this.card(parent, title || "", "h3", "aib-card--insight");
      if (ownShare) card.titleEl.prepend(h("span", "aib-insight__who", null, focus.label + " "));
      if (ins.option) {
        // The figure is part of the heading, so a screen reader hears the whole statement.
        card.titleEl.replaceChildren();
        if (at) h("span", "aib-insight__who", card.titleEl, focus.label + " ");
        if (focus.hidden) {
          h("span", null, card.titleEl, ins.option);
        } else {
          h("span", "aib-insight__figure", card.titleEl, whole(rows[0].values[at]));
          h("span", null, card.titleEl, " " + ins.text);
        }
        if (ins.note) h("p", "aib-insight__note", card.head, ins.note);
      }
      this.subtitle(card, q, series);
      // A single figure needs no bar unless there are groups to set beside it.
      if (!ins.option || series.length > 1) this.chart(h("div", null, card.body), q, rows, series);
      this.tableAndCsv(card, q, rows, series, this.fileName("overview-q" + q.id.replace(".", "-")));
    }

    /* ---------- question tabs ---------- */

    renderQuestions(tab) {
      const titled = tab.groups.some((g) => g.title);
      tab.groups.forEach((g) => {
        if (g.title) h("h3", "aib__group-title", this.panel, g.title);
        const grid = h("div", "aib__grid", this.panel);
        const cards = g.questions.map((qid) => this.questionCard(grid, qid, titled ? "h4" : "h3"));
        // A wide card takes a whole row, so an odd run of half-width cards before it (or at the end) would
        // leave the last one alone beside an empty column. Widen that one instead of reordering cards,
        // so the order on screen stays the reading and focus order.
        let run = [];
        const close = () => { if (run.length % 2) run[run.length - 1].classList.add("aib-card--wide"); run = []; };
        cards.forEach((c) => { if (c.wide) close(); else run.push(c.art); });
        close();
      });
    }

    questionCard(parent, qid, level) {
      const q = this.D.questions[qid];
      const series = this.series(qid);
      // Long answers need the full width to stay readable beside their bars.
      const wide = q.options.some((o) => o.length > 60);
      const card = this.card(parent, q.text, level, wide ? "aib-card--wide" : null);
      this.subtitle(card, q, series);
      const rows = this.rowsFor(q, series, q.options.map((o, i) => i));
      this.chart(h("div", null, card.body), q, rows, series);
      this.tableAndCsv(card, q, rows, series, this.fileName("q" + qid.replace(".", "-")));
      return { art: card.art, wide };
    }

    /* ---------- page export ---------- */

    exportPage(tab) {
      const ov = this.D.overview;
      const qids = tab.id === "overview"
        ? [ov.headline.question].concat(ov.insights.map((i) => i.question))
        : [].concat(...tab.groups.map((g) => g.questions));
      const unique = [...new Set(qids)];
      const labels = this.series(unique[0]).map((s) => s.label);
      const columns = ["Question", "Question text", "Asked of", "Percentage", "Answer"];
      labels.forEach((l) => columns.push(`${l} (%)`, `${l} n`, `${l} note`));
      const rows = [];
      unique.forEach((qid) => {
        const q = this.D.questions[qid];
        const series = this.series(qid);
        // "Q" keeps spreadsheets from reading 3.10 as the number 3.1.
        const lead = ["Q" + qid, q.text, this.D.bases[q.base] || q.base, METHODS[this.method(q)].label];
        q.options.forEach((label, i) => {
          const row = lead.concat([label]);
          series.forEach((s) => {
            if (s.hidden) row.push("", "", HIDDEN);
            else row.push(one(this.pct(q, s.cell, i)), String(s.n), s.caution ? CAUTION : "");
          });
          rows.push(row);
        });
      });
      C().downloadCSV(this.fileName(tab.id + "-all"), columns, rows, this.notice());
    }

    /* ---------- about ---------- */

    methodText() {
      const multi = "For questions that allow more than one answer, ";
      const single = " Single-answer questions are the same under both methods.";
      return this.state.pct === "answers"
        ? multi + "this dashboard shows each answer's share of all answers given, so a question's figures add up to 100%. As a % of organisations, each figure would instead be the share of organisations that chose that answer, and the figures could add up to more than 100%." + single
        : multi + "this dashboard shows the % of organisations that chose each answer, so a question's figures can add up to more than 100%. As a share of all answers, each figure would instead be divided by the total number of answers given, and the figures would add up to 100%." + single;
    }

    // Refreshed on every render, so it follows the Wave select.
    waveText() {
      const w = this.wave();
      const dates = w.fieldwork ? `, which ran from ${longDate(w.fieldwork[0])} to ${longDate(w.fieldwork[1])}` : "";
      return `These results are from ${w.label} of the ${this.M.title} survey${dates}. They cover ${int(w.respondents)} organisations. ${this.M.inclusion}`;
    }

    buildAbout() {
      const M = this.M;
      const about = h("details", "aib__about", this.root);
      h("summary", null, about, "About this data");
      const ab = h("div", "aib__about-body", about);
      this.waveNote = h("p", null, ab, this.waveText());
      h("p", null, ab, M.weighted
        ? `${M.weighting.replace(/^Weighted/, "Results are weighted")} The number of responses (n) on each chart is the count before weighting.`
        : "Results are unweighted. They describe the organisations that responded, not all Australian organisations.");
      const size = this.dims.size;
      if (size && size.definitions) {
        const defs = size.values.map(([id, label]) => `${label} ${(size.definitions[id] || "").replace(/ employees$/, "")}`);
        h("p", null, ab, `Business size is based on the number of employees: ${listText(defs)}.`);
      }
      this.methodNote = h("p", null, ab, this.methodText());
      h("p", null, ab, `Figures for a group with fewer than ${M.min_n} responses are not shown. For a single group, if a hidden figure could be worked out from the others, the next smallest group is hidden too. Combining filters often leaves fewer than ${M.min_n} responses, so many combinations show nothing. Figures based on ${M.min_n} to ${M.caution_n - 1} responses are marked with an asterisk (*) and the warning "${CAUTION}"`);
      h("h3", "aib__about-title", ab, "How we collect the data");
      h("p", null, ab, "Organisations take part in an online survey, with one person answering on behalf of their organisation. Their answers decide which questions they see next, so not every question is asked of every organisation. Each chart says who was asked and how many answered (n).");
      const ul = h("ul", null, ab);
      Object.entries(this.D.bases).forEach(([id, label]) => {
        if (BASE_TOPICS[id]) h("li", null, ul, `${label} answer ${BASE_TOPICS[id]}.`);
      });
    }
  }

  // Drupal behaviour on the real site; plain DOM ready in the demo.
  if (window.Drupal && window.Drupal.behaviors) {
    window.Drupal.behaviors.aiInBusinessDashboard = {
      attach(context) {
        const roots = window.once ? window.once("ai-in-business-dashboard", "[data-aib]", context) : context.querySelectorAll("[data-aib]");
        roots.forEach(init);
      },
    };
  } else {
    const start = () => document.querySelectorAll("[data-aib]").forEach(init);
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
  }
})();
