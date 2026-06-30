/* global grist */

(() => {
  // =========================
  // 1) Déclaration du mappage
  // =========================
  grist.ready({
    requiredAccess: "read table",
    allowSelectBy: true,
    columns: [
      { name: "Date", title: "Date", type: "Date,DateTime", optional: false, description: "Date de l'instance" },
      { name: "Instance", title: "Instance", type: "Text,Choice", optional: false, description: "Nom de l'instance (CTO, CODIREX, etc.)" },

      { name: "Statut", title: "Statut", type: "Text,Choice", optional: true },
      { name: "Programme", title: "Programme", type: "Text,Choice", optional: true },
      { name: "Projet", title: "Projet (le cas échéant)", type: "Text,Choice", optional: true },
      { name: "Tag", title: "Tag thématique (le cas échéant)", type: "Text,Choice,ChoiceList", optional: true },
      { name: "Sujet", title: "Sujet ou Grand Programme (si pas un Programme)", type: "Text,Choice", optional: true },
      { name: "Categorie", title: "Catégorie", type: "Text,Choice", optional: true },
      { name: "Objet", title: "Objet / Points abordés", type: "Text", optional: true },
      { name: "Referent", title: "Référent DIPSI", type: "Text,Choice", optional: true },
      { name: "InstanceThematique", title: "Instance_Thématique", type: "Text,Choice,ChoiceList", optional: true }
    ]
  });

  // =========================
  // 2) Etat du widget
  // =========================
  let allRows = [];
  let groupedInstances = [];
  let selectedInstances = new Set();
  let instanceOccurrences = new Map();

  const SELECTED_INSTANCES_STORAGE_PREFIX = "grist-instances-timeline:selectedInstances";
  const selectedInstancesStorageKey = `${SELECTED_INSTANCES_STORAGE_PREFIX}:${window.location.origin}${window.location.pathname}${window.location.search}`;

  let currentPeriodStart = new Date();
  let windowMonths = 3;
  let zoomMode = "trimestre";

  // dataset visible (pour export)
  let lastVisibleGrouped = [];

  // colonnes mappées
  let lastMappings = null;
  let enabledFields = new Set();

  // filtres / recherches
  let searchQuery = "";
  let programmeQuery = "";
  let sujetQuery = "";

  // pour éviter de recaler en boucle
  let suppressAutoRecenter = false;

  // =========================
  // 3) Helpers (normalisation)
  // =========================
  function toDate(value) {
    if (!value) return null;
    const d = (value instanceof Date) ? value : new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  function asText(value) {
    if (value === null || value === undefined) return "";
    if (Array.isArray(value)) return value.join(", ");
    return String(value);
  }

  function normalizeRow(mappedRecord) {
    const d = toDate(mappedRecord.Date);
    const instance = asText(mappedRecord.Instance).trim();
    if (!d || !instance) return null;

    return {
      dateObj: d,
      dateISO: d.toISOString().slice(0, 10),
      statut: asText(mappedRecord.Statut).trim(),
      instance,
      programme: asText(mappedRecord.Programme).trim(),
      projet: asText(mappedRecord.Projet).trim(),
      tag: asText(mappedRecord.Tag).trim(),
      sujet: asText(mappedRecord.Sujet).trim(),
      categorie: asText(mappedRecord.Categorie).trim(),
      objet: asText(mappedRecord.Objet).trim(),
      referent: asText(mappedRecord.Referent).trim(),
      instanceThematique: asText(mappedRecord.InstanceThematique).trim()
    };
  }

  function computeEnabledFields(mappings) {
    const s = new Set();
    if (!mappings) return s;
    for (const [key, val] of Object.entries(mappings)) {
      if (val) s.add(key);
    }
    return s;
  }

  // =========================
  // 4) Logique métier (grouping)
  // =========================
  function groupByDateAndInstance(rows) {
    const grouped = new Map();

    rows.forEach((r) => {
      const key = `${r.dateISO}|${r.instance}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          dateISO: r.dateISO,
          dateObj: r.dateObj,
          instance: r.instance,
          points: [],
          rawItems: []
        });
      }
      const g = grouped.get(key);
      g.rawItems.push(r);

      if (r.objet || r.programme || r.categorie || r.sujet || r.projet || r.tag) {
        g.points.push({
          objet: r.objet,
          programme: r.programme,
          sujet: r.sujet,
          categorie: r.categorie,
          projet: r.projet,
          tag: r.tag
        });
      }
    });

    instanceOccurrences = new Map();
    grouped.forEach((value) => {
      instanceOccurrences.set(value.instance, (instanceOccurrences.get(value.instance) || 0) + 1);
    });

    return Array.from(grouped.values());
  }

  function getUniqueInstances(grouped) {
    const s = new Set();
    grouped.forEach((g) => s.add(g.instance));
    return Array.from(s).sort((a, b) => a.localeCompare(b, "fr"));
  }

  function loadSavedSelectedInstances(availableInstances) {
    const available = new Set(availableInstances);

    try {
      const raw = window.localStorage.getItem(selectedInstancesStorageKey);
      if (!raw) return null;

      const saved = JSON.parse(raw);
      if (!Array.isArray(saved)) return null;

      return new Set(saved.filter(instance => available.has(instance)));
    } catch (err) {
      console.warn("Impossible de charger la sélection d'instances mémorisée", err);
      return null;
    }
  }

  function saveSelectedInstances() {
    try {
      window.localStorage.setItem(
        selectedInstancesStorageKey,
        JSON.stringify(Array.from(selectedInstances))
      );
    } catch (err) {
      console.warn("Impossible de mémoriser la sélection d'instances", err);
    }
  }

  function reconcileSelectedInstances(availableInstances) {
    const available = new Set(availableInstances);
    const saved = loadSavedSelectedInstances(availableInstances);

    if (saved) {
      selectedInstances = saved;
      return;
    }

    selectedInstances = new Set(available);
  }

  // =========================
  // 5) Style / placement
  // =========================
  function getInstanceType(instanceName) {
    const name = instanceName.toLowerCase();
    if (name.includes("innovation")) return "type-cto-innovation";
    if (name.includes("europe")) return "type-cto-europe";
    if (name.includes("recherche")) return "type-cto-recherche";
    if (name.includes("formation")) return "type-cto-formation";
    if (name.includes("transitions") || name.includes("sciences")) return "type-cto-transitions";
    if (name.includes("institution")) return "type-cto-institution";
    if (name.includes("bien-être") || name.includes("bien-etre")) return "type-cto-bien-etre";
    if (name === "codirex") return "type-codirex";
    if (name === "cotex") return "type-cotex";
    if (name === "codir-s") return "type-codir-s";
    if (name.includes("inter-cto")) return "type-inter-cto";
    if (name.includes("codev")) return "type-codev";
    return "type-cto-innovation";
  }

  function getInstancePosition(instanceName) {
    const name = instanceName.toLowerCase();
    if (name.includes("cto ") || name.includes("inter-cto")) return "cto";
    if (name.includes("codir") || name.includes("cotex") || name.includes("codev")) return "codir";
    return "cto";
  }

  // =========================
  // 6) UI: légende, filtres, stats
  // =========================
  function createLegend() {
    const legendDiv = document.getElementById("legend");
    const legendItems = [
      { label: "CTO Innovation",  typeClass: "type-cto-innovation", lane: "cto" },
      { label: "CTO Europe",      typeClass: "type-cto-europe",     lane: "cto" },
      { label: "CTO Recherche",   typeClass: "type-cto-recherche",  lane: "cto" },
      { label: "CTO Formation",   typeClass: "type-cto-formation",  lane: "cto" },
      { label: "CTO Transitions", typeClass: "type-cto-transitions",lane: "cto" },
      { label: "CTO Institution", typeClass: "type-cto-institution",lane: "cto" },
      { label: "CTO Bien-être",   typeClass: "type-cto-bien-etre",  lane: "cto" },
      { label: "Inter-CTO",       typeClass: "type-inter-cto",      lane: "cto" },

      { label: "CODIREX",         typeClass: "type-codirex",        lane: "codir" },
      { label: "COTEX",           typeClass: "type-cotex",          lane: "codir" },
      { label: "CODIR-S",         typeClass: "type-codir-s",        lane: "codir" },
      { label: "CODEV",           typeClass: "type-codev",          lane: "codir" }
    ];

    legendDiv.innerHTML = legendItems.map(it => `
      <div class="legend-item ${it.lane} ${it.typeClass}">
        <div class="timeline-dot"></div>
        <span>${it.label}</span>
      </div>
    `).join("");
  }

  function createFilterChips(instances) {
    const container = document.getElementById("filterChips");
    container.innerHTML = "";

    instances.forEach((instance) => {
      const chip = document.createElement("div");
      chip.className = `filter-chip${selectedInstances.has(instance) ? " active" : ""}`;
      const count = instanceOccurrences.get(instance) || 0;
      chip.textContent = `${instance} (${count})`;
      chip.dataset.instance = instance;

      chip.addEventListener("click", () => {
        chip.classList.toggle("active");
        if (chip.classList.contains("active")) selectedInstances.add(instance);
        else selectedInstances.delete(instance);
        saveSelectedInstances();

        applyAutoZoomAndRecenter();
        renderTimeline();
        updateStats();
      });

      container.appendChild(chip);
    });
  }

  function updateStats() {
    const statsDiv = document.getElementById("stats");
    const filtered = groupedInstances
      .filter((g) => selectedInstances.has(g.instance))
      .filter(groupMatchesFilters);

    const totalPoints = filtered.reduce((sum, g) => sum + (g.rawItems ? g.rawItems.length : 0), 0);

    statsDiv.innerHTML = `
      <div class="stat"><strong>${filtered.length}</strong> occurrences d'instance</div>
      <div class="stat"><strong>${totalPoints}</strong> lignes / points</div>
      <div class="stat"><strong>${selectedInstances.size}</strong> / ${instanceOccurrences.size} instances sélectionnées</div>
    `;
  }

  // =========================
  // 6bis) Recherche / filtres
  // =========================
  function norm(str) {
    return String(str || "").toLowerCase().trim();
  }

  function includesLoose(haystack, needle) {
    const h = norm(haystack);
    const n = norm(needle);
    if (!n) return true;
    return h.includes(n);
  }

  function rowMatchesProgramme(r) {
    if (!programmeQuery.trim()) return true;
    if (!enabledFields.has("Programme")) return true;
    return includesLoose(r.programme, programmeQuery);
  }

  function rowMatchesSujet(r) {
    if (!sujetQuery.trim()) return true;
    if (!enabledFields.has("Sujet")) return true;
    return includesLoose(r.sujet, sujetQuery);
  }

  function rowMatchesGlobalSearch(r) {
    const q = norm(searchQuery);
    if (!q) return true;

    const fields = [];
    if (enabledFields.has("Instance")) fields.push(r.instance);
    if (enabledFields.has("Statut")) fields.push(r.statut);
    if (enabledFields.has("Programme")) fields.push(r.programme);
    if (enabledFields.has("Projet")) fields.push(r.projet);
    if (enabledFields.has("Tag")) fields.push(r.tag);
    if (enabledFields.has("Sujet")) fields.push(r.sujet);
    if (enabledFields.has("Categorie")) fields.push(r.categorie);
    if (enabledFields.has("Objet")) fields.push(r.objet);
    if (enabledFields.has("Referent")) fields.push(r.referent);
    if (enabledFields.has("InstanceThematique")) fields.push(r.instanceThematique);

    return fields.some(v => norm(v).includes(q));
  }

  function groupMatchesFilters(g) {
    const rows = g.rawItems || [];
    return rows.some(r =>
      rowMatchesProgramme(r) &&
      rowMatchesSujet(r) &&
      rowMatchesGlobalSearch(r)
    );
  }

  function isAnySearchActive() {
    return !!(searchQuery.trim() || programmeQuery.trim() || sujetQuery.trim());
  }

  // =========================
  // 6ter) Datalist Programme
  // =========================
  function refreshProgrammeDatalist() {
    const list = document.getElementById("programmeList");
    if (!list) return;

    const programmes = new Set();
    for (const r of allRows) {
      const p = (r.programme || "").trim();
      if (p) programmes.add(p);
    }
    const arr = Array.from(programmes).sort((a, b) => a.localeCompare(b, "fr"));

    const q = norm(programmeQuery);
    const filtered = q ? arr.filter(p => norm(p).includes(q)) : arr;

    list.innerHTML = filtered.slice(0, 200)
      .map(p => `<option value="${escapeHtml(p)}"></option>`)
      .join("");
  }

  // =========================
  // 7) Navigation / zoom
  // =========================
  function updatePeriodInfo() {
    const periodEnd = new Date(currentPeriodStart);
    periodEnd.setMonth(periodEnd.getMonth() + windowMonths);

    document.getElementById("periodInfo").textContent =
      `${currentPeriodStart.toLocaleDateString("fr-FR", { month: "long", year: "numeric" })} - ` +
      `${periodEnd.toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}`;
  }

  function setZoom(mode, { silent = false } = {}) {
    zoomMode = mode;
    windowMonths = (mode === "annee") ? 12 : 3;

    const btnT = document.getElementById("btnTrimestre");
    const btnA = document.getElementById("btnAnnee");

    btnT.style.background = (mode === "trimestre") ? "var(--color-primary)" : "var(--color-bg-surface)";
    btnT.style.color = (mode === "trimestre") ? "var(--color-bg-base)" : "var(--color-text-primary)";

    btnA.style.background = (mode === "annee") ? "var(--color-primary)" : "var(--color-bg-surface)";
    btnA.style.color = (mode === "annee") ? "var(--color-bg-base)" : "var(--color-text-primary)";

    if (!silent) {
      renderTimeline();
      updatePeriodInfo();
    }
  }

  function shiftPeriodMonths(delta) {
    currentPeriodStart.setMonth(currentPeriodStart.getMonth() + delta);
  }

  function previousPeriod() {
    suppressAutoRecenter = true;
    shiftPeriodMonths(-1);
    renderTimeline();
    updatePeriodInfo();
    suppressAutoRecenter = false;
  }

  function nextPeriod() {
    suppressAutoRecenter = true;
    shiftPeriodMonths(+1);
    renderTimeline();
    updatePeriodInfo();
    suppressAutoRecenter = false;
  }

  // Aujourd'hui : si pas de filtre -> aujourd'hui au milieu ; sinon -> max à droite
  function resetPeriod() {
    if (isAnySearchActive()) {
      applyAutoZoomAndRecenter({ force: true });
    } else {
      const today = new Date();
      currentPeriodStart = new Date(today);
      currentPeriodStart.setMonth(currentPeriodStart.getMonth() - Math.floor(windowMonths / 2));
    }
    renderTimeline();
    updatePeriodInfo();
  }

  // =========================
  // 7bis) Auto zoom + recenter
  // =========================
  function getGroupsMatchingAllFilters() {
    return groupedInstances
      .filter((g) => selectedInstances.has(g.instance))
      .filter(groupMatchesFilters);
  }

  function recenterToDateMax(groups) {
    if (!groups.length) return;
    let max = groups[0].dateObj;
    for (const g of groups) {
      if (g.dateObj > max) max = g.dateObj;
    }
    // afficher les 12 mois qui mènent jusqu’à max (max à droite)
    const start = new Date(max);
    start.setMonth(start.getMonth() - (windowMonths - 1));
    // petite normalisation : premier jour du mois
    start.setDate(1);
    currentPeriodStart = start;
  }

  function recenterTodayMiddle() {
    const today = new Date();
    const start = new Date(today);
    start.setMonth(start.getMonth() - Math.floor(windowMonths / 2));
    start.setDate(1);
    currentPeriodStart = start;
  }

  function applyAutoZoomAndRecenter({ force = false } = {}) {
    if (suppressAutoRecenter) return;

    const active = isAnySearchActive();
    if (!active && !force) {
      // si rien d'actif, on ne force pas un recenter (sauf resetPeriod)
      return;
    }

    if (active) {
      // passer en Année
      if (zoomMode !== "annee") setZoom("annee", { silent: true });

      // recaler sur max à droite
      const groups = getGroupsMatchingAllFilters();
      recenterToDateMax(groups);
    } else if (force) {
      // force sans filtre -> aujourd'hui au milieu
      recenterTodayMiddle();
    }
  }

  // =========================
  // 8) Rendering timeline
  // =========================
  function renderTimeline() {
    const timeline = document.getElementById("timeline");

    // auto recenter si filtre actif
    if (isAnySearchActive()) applyAutoZoomAndRecenter();

    const filtered = getGroupsMatchingAllFilters();

    timeline.innerHTML = '<div class="timeline-axis"></div><div class="month-labels" id="monthLabels"></div>';

    if (filtered.length === 0) {
      lastVisibleGrouped = [];
      return;
    }

    const periodEnd = new Date(currentPeriodStart);
    periodEnd.setMonth(periodEnd.getMonth() + windowMonths);

    // ligne aujourd'hui si dans la fenêtre
    const today = new Date();
    if (today >= currentPeriodStart && today < periodEnd) {
      const timeRange = periodEnd - currentPeriodStart;
      const todayPosition = ((today - currentPeriodStart) / timeRange) * 100;

      const todayLine = document.createElement("div");
      todayLine.className = "today-line";
      todayLine.style.left = `${todayPosition}%`;

      const todayLabel = document.createElement("div");
      todayLabel.className = "today-label";
      todayLabel.textContent = "Aujourd'hui";
      todayLine.appendChild(todayLabel);

      timeline.appendChild(todayLine);
    }

    // visible dans la période
    const visible = filtered.filter((g) => g.dateObj >= currentPeriodStart && g.dateObj < periodEnd);
    lastVisibleGrouped = visible;

    if (visible.length === 0) {
      timeline.innerHTML += '<div style="text-align:center;color:var(--color-text-muted);padding:40px;">Aucune instance dans cette période</div>';
      return;
    }

    visible.sort((a, b) => a.dateObj - b.dateObj);

    const minDate = new Date(currentPeriodStart);
    const maxDate = new Date(periodEnd);
    const timeRange = maxDate - minDate;

    const monthLabels = document.getElementById("monthLabels");
    const months = [];
    const cur = new Date(minDate);
    while (cur < maxDate) { months.push(new Date(cur)); cur.setMonth(cur.getMonth() + 1); }
    const monthNames = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

    months.forEach((m, idx) => {
      const startPos = ((m - minDate) / timeRange) * 100;
      const next = new Date(m); next.setMonth(next.getMonth() + 1);
      const endPos = next <= maxDate ? ((next - minDate) / timeRange) * 100 : 100;

      const label = document.createElement("div");
      label.className = "month-label";
      label.style.left = `${startPos}%`;
      label.style.width = `${endPos - startPos}%`;
      label.textContent = `${monthNames[m.getMonth()]} ${m.getFullYear()}`;
      monthLabels.appendChild(label);

      const tickStart = document.createElement("div");
      tickStart.className = "month-tick";
      tickStart.style.left = `${startPos}%`;
      monthLabels.appendChild(tickStart);

      if (idx === months.length - 1 || next > maxDate) {
        const tickEnd = document.createElement("div");
        tickEnd.className = "month-tick";
        tickEnd.style.left = `${endPos}%`;
        monthLabels.appendChild(tickEnd);
      }
    });

    const datePositions = new Map();

    visible.forEach((item) => {
      const position = ((item.dateObj - minDate) / timeRange) * 100;
      const lane = getInstancePosition(item.instance);
      const dateKey = `${item.dateISO}|${lane}`;

      const offset = datePositions.get(dateKey) || 0;
      datePositions.set(dateKey, offset + 1);

      const timelineItem = document.createElement("div");
      const typeClass = getInstanceType(item.instance);
      timelineItem.className = `timeline-item ${lane} ${typeClass}`;
      timelineItem.style.left = `${position}%`;
      timelineItem.style.top = lane === "cto"
        ? `calc(58% + ${offset * 25}px)`
        : `calc(42% - ${offset * 25}px)`;

      const dot = document.createElement("div");
      dot.className = "timeline-dot";

      const label = document.createElement("div");
      label.className = "timeline-label";
      label.textContent = `${item.instance}\n${item.dateObj.toLocaleDateString("fr-FR")}`;

      timelineItem.appendChild(dot);
      timelineItem.appendChild(label);

      timelineItem.addEventListener("click", () => {
        document.querySelectorAll(".timeline-item").forEach((el) => el.classList.remove("active"));
        timelineItem.classList.add("active");
        showDetails(item);
      });

      timeline.appendChild(timelineItem);
    });
  }

  // =========================
  // 9) Détails (sidebar) + surbrillance
  // =========================
  function escapeHtml(str) {
    return String(str || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function escapeRegExp(str) {
    return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlightEscapedHtml(escapedText, patterns) {
    let out = escapedText;

    const cleaned = (patterns || [])
      .map(p => String(p || "").trim())
      .filter(Boolean);

    cleaned.sort((a, b) => b.length - a.length);

    for (const pat of cleaned) {
      const patEsc = escapeRegExp(escapeHtml(pat));
      if (!patEsc) continue;
      const re = new RegExp(patEsc, "gi");
      out = out.replace(re, (m) => `<mark>${m}</mark>`);
    }
    return out;
  }

  function getHighlightPatterns() {
    const patterns = [];

    if (programmeQuery && programmeQuery.trim()) patterns.push(programmeQuery.trim());

    if (sujetQuery && sujetQuery.trim()) {
      patterns.push(sujetQuery.trim());
      patterns.push(...String(sujetQuery).trim().split(/\s+/));
    }

    if (searchQuery && searchQuery.trim()) {
      patterns.push(searchQuery.trim());
      patterns.push(...String(searchQuery).trim().split(/\s+/));
    }

    return Array.from(new Set(patterns.map(p => p.trim()).filter(Boolean)));
  }

  function showDetails(groupedItem) {
    const sidebar = document.getElementById("sidebar");
    const rowsAll = groupedItem.rawItems || [];

    const rows = rowsAll.filter(r =>
      rowMatchesProgramme(r) &&
      rowMatchesSujet(r) &&
      rowMatchesGlobalSearch(r)
    );

    const highlightPatterns = getHighlightPatterns();

    let pointsHtml = "";

    if (rows.length) {
      pointsHtml = '<ul class="points-list">';

      rows.forEach((r) => {
        const objetDisplay = r.objet || "Point abordé";

        const parts = [];
        const badges = [];

        if (enabledFields.has("Programme") && r.programme) {
          const v = highlightEscapedHtml(escapeHtml(r.programme), highlightPatterns);
          parts.push(`📋 ${v}`);
        } else if (enabledFields.has("Sujet") && r.sujet) {
          const v = highlightEscapedHtml(escapeHtml(r.sujet), highlightPatterns);
          parts.push(`📋 ${v}`);
        }

        if (enabledFields.has("Projet") && r.projet) {
          const v = highlightEscapedHtml(escapeHtml(r.projet), highlightPatterns);
          parts.push(`🧩 ${v}`);
        }

        if (enabledFields.has("Tag") && r.tag) {
          const v = highlightEscapedHtml(escapeHtml(r.tag), highlightPatterns);
          parts.push(`🏷️ ${v}`);
        }

        if (enabledFields.has("Categorie") && r.categorie) {
          const v = highlightEscapedHtml(escapeHtml(r.categorie), highlightPatterns);
          badges.push(`<span class="badge">${v}</span>`);
        }

        if (enabledFields.has("Statut") && r.statut) {
          const v = highlightEscapedHtml(escapeHtml(r.statut), highlightPatterns);
          badges.push(`<span class="badge">${v}</span>`);
        }

        if (enabledFields.has("Referent") && r.referent) {
          const v = highlightEscapedHtml(escapeHtml(r.referent), highlightPatterns);
          parts.push(`👤 ${v}`);
        }

        const objetHtml = highlightEscapedHtml(escapeHtml(objetDisplay), highlightPatterns);

        pointsHtml += `
          <li class="point-item">
            <div class="point-header">${objetHtml}</div>
            <div class="point-meta">
              ${parts.map(p => `<span>${p}</span>`).join("")}
              ${badges.join("")}
            </div>
          </li>
        `;
      });

      pointsHtml += "</ul>";
    } else {
      pointsHtml = `
        <p style="color: var(--color-text-muted); font-style: italic;">
          Aucun point de cette occurrence ne correspond aux filtres / recherches en cours.
        </p>
      `;
    }

    sidebar.innerHTML = `
      <h2>Détails de l'instance</h2>
      <div class="instance-header">
        <div class="instance-name">${escapeHtml(groupedItem.instance)}</div>
        <div class="instance-date">${groupedItem.dateObj.toLocaleDateString("fr-FR", {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric"
        })}</div>
      </div>

      <h3 style="margin-bottom: 12px; font-size: 1rem; color: var(--color-text-secondary);">
        Lignes / points (${rows.length}${rowsAll.length !== rows.length ? ` / ${rowsAll.length}` : ""})
      </h3>

      ${pointsHtml}
    `;
  }

  // =========================
  // 10) Export CSV - colonnes mappées
  // =========================
  function exportToCSV() {
    const rows = [];

    const exportKeys = [
      "Date", "Instance", "Statut", "Programme", "Projet", "Tag", "Sujet",
      "Categorie", "Objet", "Referent", "InstanceThematique"
    ].filter(k => enabledFields.has(k));

    if (!exportKeys.includes("Date")) exportKeys.unshift("Date");
    if (!exportKeys.includes("Instance")) exportKeys.splice(1, 0, "Instance");

    lastVisibleGrouped.forEach((g) => {
      (g.rawItems || [])
        .filter(r => rowMatchesProgramme(r) && rowMatchesSujet(r) && rowMatchesGlobalSearch(r))
        .forEach((r) => {
          const o = {};
          exportKeys.forEach((k) => {
            if (k === "Date") o.Date = r.dateISO;
            else if (k === "Instance") o.Instance = r.instance;
            else if (k === "Statut") o.Statut = r.statut;
            else if (k === "Programme") o.Programme = r.programme;
            else if (k === "Projet") o.Projet = r.projet;
            else if (k === "Tag") o.Tag = r.tag;
            else if (k === "Sujet") o.Sujet = r.sujet;
            else if (k === "Categorie") o.Categorie = r.categorie;
            else if (k === "Objet") o.Objet = r.objet;
            else if (k === "Referent") o.Referent = r.referent;
            else if (k === "InstanceThematique") o.InstanceThematique = r.instanceThematique;
          });
          rows.push(o);
        });
    });

    const header = exportKeys.slice();
    const lines = [header.join(",")].concat(
      rows.map((o) => header.map((k) => csvCell(o[k])).join(","))
    );

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = "timeline_instances.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function csvCell(v) {
    const s = String(v ?? "");
    const needs = /[",\n\r]/.test(s);
    const escaped = s.replaceAll('"', '""');
    return needs ? `"${escaped}"` : escaped;
  }

  // =========================
  // 11) Select all / none
  // =========================
  function selectAll() {
    selectedInstances.clear();
    instanceOccurrences.forEach((_, inst) => selectedInstances.add(inst));
    document.querySelectorAll(".filter-chip").forEach((c) => c.classList.add("active"));
    saveSelectedInstances();
    applyAutoZoomAndRecenter();
    renderTimeline();
    updateStats();
  }

  function deselectAll() {
    selectedInstances.clear();
    document.querySelectorAll(".filter-chip").forEach((c) => c.classList.remove("active"));
    saveSelectedInstances();
    applyAutoZoomAndRecenter();
    renderTimeline();
    updateStats();
  }

  // =========================
  // 12) Inputs recherche + X + boutons
  // =========================
  function setClearButtonVisibility(inputEl, btnEl) {
    if (!inputEl || !btnEl) return;
    btnEl.style.display = inputEl.value ? "flex" : "none";
  }

  function wireClear(inputId, btnId, onClear) {
    const input = document.getElementById(inputId);
    const btn = document.getElementById(btnId);
    if (!input || !btn) return;

    // init
    setClearButtonVisibility(input, btn);

    input.addEventListener("input", () => {
      setClearButtonVisibility(input, btn);
    });

    btn.addEventListener("click", () => {
      input.value = "";
      setClearButtonVisibility(input, btn);
      input.focus();
      onClear();
    });
  }

  function wireButtons() {
    document.getElementById("btnPrev").addEventListener("click", previousPeriod);
    document.getElementById("btnNext").addEventListener("click", nextPeriod);
    document.getElementById("btnToday").addEventListener("click", resetPeriod);
    document.getElementById("btnTrimestre").addEventListener("click", () => {
      suppressAutoRecenter = true;
      setZoom("trimestre");
      // recentrer aujourd'hui au milieu pour trimestre
      recenterTodayMiddle();
      renderTimeline();
      updatePeriodInfo();
      suppressAutoRecenter = false;
    });
    document.getElementById("btnAnnee").addEventListener("click", () => {
      suppressAutoRecenter = true;
      setZoom("annee");
      // si filtre actif -> max à droite ; sinon aujourd'hui au milieu
      if (isAnySearchActive()) applyAutoZoomAndRecenter({ force: true });
      else recenterTodayMiddle();
      renderTimeline();
      updatePeriodInfo();
      suppressAutoRecenter = false;
    });

    document.getElementById("btnSelectAll").addEventListener("click", selectAll);
    document.getElementById("btnDeselectAll").addEventListener("click", deselectAll);
    document.getElementById("btnExport").addEventListener("click", exportToCSV);

    // Recherche globale
    const s = document.getElementById("searchInput");
    s.addEventListener("input", () => {
      searchQuery = s.value || "";
      applyAutoZoomAndRecenter();
      renderTimeline();
      updateStats();
    });

    // Programme
    const p = document.getElementById("programmeInput");
    p.addEventListener("input", () => {
      programmeQuery = p.value || "";
      refreshProgrammeDatalist();
      applyAutoZoomAndRecenter();
      renderTimeline();
      updateStats();
    });

    // Sujet
    const su = document.getElementById("sujetInput");
    su.addEventListener("input", () => {
      sujetQuery = su.value || "";
      applyAutoZoomAndRecenter();
      renderTimeline();
      updateStats();
    });

    // X clear buttons
    wireClear("searchInput", "clearSearch", () => {
      searchQuery = "";
      applyAutoZoomAndRecenter({ force: true });
      renderTimeline();
      updateStats();
    });

    wireClear("programmeInput", "clearProgramme", () => {
      programmeQuery = "";
      refreshProgrammeDatalist();
      applyAutoZoomAndRecenter({ force: true });
      renderTimeline();
      updateStats();
    });

    wireClear("sujetInput", "clearSujet", () => {
      sujetQuery = "";
      applyAutoZoomAndRecenter({ force: true });
      renderTimeline();
      updateStats();
    });
  }

  function showConfigMessage(msg) {
    const sidebar = document.getElementById("sidebar");
    sidebar.innerHTML = `
      <div class="sidebar-empty">
        ${escapeHtml(msg)}
      </div>
    `;
  }

  // =========================
  // 13) Init UI
  // =========================
  function initStaticUi() {
    wireButtons();
    createLegend();

    // par défaut: aujourd'hui au milieu (trimestre)
    const today = new Date();
    currentPeriodStart = new Date(today);
    currentPeriodStart.setMonth(currentPeriodStart.getMonth() - Math.floor(windowMonths / 2));
    currentPeriodStart.setDate(1);

    setZoom("trimestre", { silent: true });
    updatePeriodInfo();
  }

  initStaticUi();

  // =========================
  // 14) Grist hook
  // =========================
  grist.onRecords((records, mappings) => {
    lastMappings = mappings || null;
    enabledFields = computeEnabledFields(lastMappings);

    const mapped = grist.mapColumnNames(records, { mappings });
    if (!mapped) {
      allRows = [];
      groupedInstances = [];
      instanceOccurrences = new Map();
      selectedInstances = new Set();
      document.getElementById("filterChips").innerHTML = "";
      document.getElementById("stats").innerHTML = "";
      document.getElementById("timeline").innerHTML = '<div class="timeline-axis"></div><div class="month-labels" id="monthLabels"></div>';
      showConfigMessage("Veuillez mapper au minimum les colonnes requises : Date et Instance (panneau de droite).");
      return;
    }

    const arr = Array.isArray(mapped) ? mapped : [];
    const normalized = [];
    for (const rec of arr) {
      const n = normalizeRow(rec);
      if (n) normalized.push(n);
    }

    allRows = normalized;
    groupedInstances = groupByDateAndInstance(allRows);

    const uniqueInstances = getUniqueInstances(groupedInstances);
    reconcileSelectedInstances(uniqueInstances);
    createFilterChips(uniqueInstances);

    refreshProgrammeDatalist();

    if (uniqueInstances.length === 0) {
      showConfigMessage("Aucune donnée disponible dans la vue/table sélectionnée (ou filtres actifs).");
      document.getElementById("stats").innerHTML = "";
      document.getElementById("timeline").innerHTML = '<div class="timeline-axis"></div><div class="month-labels" id="monthLabels"></div>';
      return;
    }

    // si filtres actifs -> auto année + max à droite
    applyAutoZoomAndRecenter();

    renderTimeline();
    updateStats();
    updatePeriodInfo();
  });
})();
