(function () {
  "use strict";

  const GPUS = window.GPU_DATABASE || [];
  const GPU_BY_ID = new Map(GPUS.map((g) => [g.id, g]));

  // Precompute derived TechPowerUp-style metrics
  GPUS.forEach((gpu) => {
    gpu.fp32Tflops = Number(((gpu.cores * gpu.boostClockMHz * 2) / 1e6).toFixed(2));
    gpu.pixelRateGPix = Number(((gpu.rops * gpu.boostClockMHz) / 1000).toFixed(1));
    gpu.textureRateGTex = Number(((gpu.tmus * gpu.boostClockMHz) / 1000).toFixed(1));
    gpu.searchBlob = [
      gpu.name,
      gpu.vendor,
      gpu.seriesLabel,
      gpu.architecture,
      gpu.chip,
      gpu.memoryType,
      gpu.busInterface,
      `${gpu.memorySizeGB}gb`,
      `${gpu.memoryBusBits}bit`
    ]
      .join(" ")
      .toLowerCase();
  });

  const DEFAULT_COMPARE = ["nvidia-rtx-5070-ti", "amd-rx-9070-xt"];
  const DEFAULT_BASELINE = "nvidia-rtx-3060-12gb";
  const STORAGE_COMPARE_KEY = "gpubench_compare_slots";

  function loadInitialCompareSlots() {
    // 1. Check URL ?gpus=id1,id2
    const params = new URLSearchParams(window.location.search);
    const urlGpus = params.get("gpus");
    if (urlGpus) {
      const parsed = urlGpus
        .split(",")
        .map((id) => id.trim())
        .filter((id) => GPU_BY_ID.has(id))
        .slice(0, 4);
      if (parsed.length > 0) {
        while (parsed.length < 2) parsed.push(null);
        return parsed;
      }
    }

    // 2. Fallback to localStorage
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_COMPARE_KEY) || "null");
      if (Array.isArray(saved) && saved.length >= 2) {
        const cleaned = saved.slice(0, 4).map((id) => (id && GPU_BY_ID.has(id) ? id : null));
        return cleaned;
      }
    } catch (_) {
      // Ignore malformed storage
    }

    return [...DEFAULT_COMPARE];
  }

  const ALLOWED_THEMES = new Set(["tpu-classic", "obsidian"]);
  const savedTheme = localStorage.getItem("gpubench_theme");

  const state = {
    theme: ALLOWED_THEMES.has(savedTheme) ? savedTheme : "tpu-classic",
    series: "ALL",
    vendor: "ALL",
    memory: "ALL",
    bus: "ALL",
    search: "",
    sortKey: "relPerf",
    sortDir: "desc",
    compareSlots: loadInitialCompareSlots(),
    benchMetric: "relPerf",
    benchBaselineId: DEFAULT_BASELINE,
    modalGpuId: null
  };

  // DOM References (page-aware: index.html has table/benchmark; compare.html has compareSlots/compareOutput)
  const el = {
    html: document.documentElement,
    themeSwatches: document.getElementById("theme-swatches"),
    seriesTabs: document.getElementById("series-tabs"),
    searchInput: document.getElementById("search-input"),
    vendorSelect: document.getElementById("vendor-select"),
    memorySelect: document.getElementById("memory-select"),
    busSelect: document.getElementById("bus-select"),
    sortSelect: document.getElementById("sort-select"),
    resetFiltersBtn: document.getElementById("reset-filters-btn"),
    tableBody: document.getElementById("gpu-table-body"),
    gpuTable: document.getElementById("gpu-table"),
    emptyTableState: document.getElementById("empty-table-state"),
    statTotal: document.getElementById("stat-total-gpus"),
    statNvidia: document.getElementById("stat-nvidia-count"),
    statAmd: document.getElementById("stat-amd-count"),
    statVisible: document.getElementById("stat-visible-count"),
    navCompareCount: document.getElementById("nav-compare-count"),
    navCompareLink: document.querySelector('.main-nav [data-nav="compare"]'),
    compareSlotsWrap: document.getElementById("compare-slots"),
    compareOutput: document.getElementById("compare-output"),
    addSlotBtn: document.getElementById("add-compare-slot-btn"),
    clearCompareBtn: document.getElementById("clear-compare-btn"),
    benchMetricSelect: document.getElementById("bench-metric-select"),
    benchBaselineSelect: document.getElementById("bench-baseline-select"),
    baselinePickerWrap: document.getElementById("baseline-picker-wrap"),
    benchmarkChart: document.getElementById("benchmark-chart"),
    stickyTray: document.getElementById("sticky-compare-tray"),
    trayItems: document.getElementById("tray-items"),
    trayJumpBtn: document.getElementById("tray-jump-btn"),
    modal: document.getElementById("gpu-modal"),
    modalBackdrop: document.getElementById("modal-backdrop"),
    modalCloseBtn: document.getElementById("modal-close-btn"),
    modalCloseFooter: document.getElementById("modal-close-footer"),
    modalVendorBadge: document.getElementById("modal-vendor-badge"),
    modalTitle: document.getElementById("modal-gpu-title"),
    modalSub: document.getElementById("modal-gpu-sub"),
    modalBody: document.getElementById("modal-body"),
    modalCompareBtn: document.getElementById("modal-compare-btn")
  };

  // =========================================================================
  // Theme Engine
  // =========================================================================
  function applyTheme(themeId) {
    const nextTheme = ALLOWED_THEMES.has(themeId) ? themeId : "tpu-classic";
    state.theme = nextTheme;
    el.html.setAttribute("data-theme", nextTheme);
    localStorage.setItem("gpubench_theme", nextTheme);
    localStorage.removeItem("gpubench_accent");

    if (el.themeSwatches) {
      el.themeSwatches.querySelectorAll(".swatch-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.themeId === nextTheme);
      });
    }
  }

  // =========================================================================
  // Filtering & Sorting
  // =========================================================================
  function getFilteredGpus() {
    const tokens = state.search.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const filtered = GPUS.filter((g) => {
      if (state.series !== "ALL" && g.series !== state.series) return false;
      if (state.vendor !== "ALL" && g.vendor !== state.vendor) return false;
      if (state.memory !== "ALL" && g.memorySizeGB !== Number(state.memory)) return false;
      if (state.bus !== "ALL" && !g.busInterface.startsWith(state.bus)) return false;
      if (tokens.length > 0 && !tokens.every((t) => g.searchBlob.includes(t))) return false;
      return true;
    });

    const dir = state.sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      const av = a[state.sortKey];
      const bv = b[state.sortKey];
      if (typeof av === "number" && typeof bv === "number") {
        return (av - bv) * dir;
      }
      return String(av).localeCompare(String(bv)) * dir;
    });

    return filtered;
  }

  function getActiveCompareIds() {
    return state.compareSlots.filter((id) => id && GPU_BY_ID.has(id));
  }

  function persistCompareSlots() {
    try {
      localStorage.setItem(STORAGE_COMPARE_KEY, JSON.stringify(state.compareSlots));
    } catch (_) {
      // Ignore storage failures
    }

    const activeIds = getActiveCompareIds();
    const compareHref = activeIds.length > 0 ? `compare.html?gpus=${encodeURIComponent(activeIds.join(","))}` : "compare.html";
    if (el.navCompareLink) el.navCompareLink.setAttribute("href", compareHref);
    if (el.trayJumpBtn) el.trayJumpBtn.setAttribute("href", compareHref);
    if (el.navCompareCount) el.navCompareCount.textContent = activeIds.length;
  }

  function formatRelPerf(gpu) {
    const baseGpu = GPU_BY_ID.get(state.benchBaselineId) || GPUS[0];
    return Math.round((gpu.relPerf / baseGpu.relPerf) * 100);
  }

  // =========================================================================
  // Render Database Table (index.html)
  // =========================================================================
  function renderTable() {
    if (!el.tableBody) return;

    const rows = getFilteredGpus();
    const activeIds = new Set(getActiveCompareIds());

    el.statTotal.textContent = GPUS.length;
    el.statNvidia.textContent = GPUS.filter((g) => g.vendor === "NVIDIA").length;
    el.statAmd.textContent = GPUS.filter((g) => g.vendor === "AMD").length;
    el.statVisible.textContent = rows.length;

    if (rows.length === 0) {
      el.tableBody.innerHTML = "";
      el.emptyTableState.classList.remove("hidden");
    } else {
      el.emptyTableState.classList.add("hidden");
      const maxRel = Math.max(...rows.map((r) => formatRelPerf(r)), 100);

      el.tableBody.innerHTML = rows
        .map((gpu) => {
          const isCompared = activeIds.has(gpu.id);
          const relPct = formatRelPerf(gpu);
          const barWidth = Math.max(4, Math.min(100, Math.round((relPct / maxRel) * 100)));
          const vendorCls = gpu.vendor === "NVIDIA" ? "nvidia" : "amd";
          const clockLine = gpu.gameClockMHz
            ? `${gpu.baseClockMHz} / ${gpu.gameClockMHz} / ${gpu.boostClockMHz} MHz`
            : `${gpu.baseClockMHz} / ${gpu.boostClockMHz} MHz`;
          const clockNote = gpu.gameClockMHz
            ? `Base / Game / Boost • Mem ${gpu.memoryClockMHz} MHz`
            : `Base / Boost • Mem ${gpu.memoryClockMHz} MHz`;

          return `
            <tr class="${isCompared ? "is-compared" : ""}">
              <td class="cell-name">
                <button type="button" class="gpu-link-btn" data-open-gpu="${gpu.id}">${escapeHtml(gpu.name)}</button>
                <div class="gpu-sub">
                  <span class="vendor-pill ${vendorCls}">${gpu.vendor}</span>
                  <span>${escapeHtml(gpu.seriesLabel)}</span>
                </div>
              </td>
              <td>
                <div class="spec-primary">${escapeHtml(gpu.chip)}</div>
                <div class="spec-secondary">${escapeHtml(gpu.architecture)}</div>
              </td>
              <td class="mono">${escapeHtml(gpu.releaseDate)}</td>
              <td>
                <div class="spec-primary">${escapeHtml(gpu.busInterface)}</div>
                <div class="spec-secondary">${gpu.memoryBusBits}-bit bus</div>
              </td>
              <td>
                <div class="spec-primary">${gpu.memorySizeGB} GB ${escapeHtml(gpu.memoryType)}</div>
                <div class="spec-secondary">${gpu.memoryEffectiveGbps} Gbps • ${gpu.memoryBandwidthGBs.toFixed(0)} GB/s</div>
              </td>
              <td>
                <div class="spec-primary">${gpu.cores.toLocaleString()}</div>
                <div class="spec-secondary">${gpu.tmus} TMUs • ${gpu.rops} ROPs</div>
              </td>
              <td>
                <div class="spec-primary">${clockLine}</div>
                <div class="spec-secondary">${clockNote}</div>
              </td>
              <td class="perf-cell">
                <div class="perf-row">
                  <div class="perf-bar-track"><div class="perf-bar-fill" style="width:${barWidth}%"></div></div>
                  <span class="perf-val">${relPct}%</span>
                </div>
                <div class="spec-secondary">${gpu.fp32Tflops} TFLOPS • ${gpu.tdpW} W</div>
              </td>
              <td class="col-action" style="text-align:center;">
                <button type="button" class="compare-toggle-btn ${isCompared ? "active" : ""}" data-toggle-compare="${gpu.id}">
                  ${isCompared ? "✓ Added" : "+ Compare"}
                </button>
              </td>
            </tr>
          `;
        })
        .join("");
    }

    el.gpuTable.querySelectorAll("thead th[data-sort]").forEach((th) => {
      const ind = th.querySelector(".sort-ind");
      if (th.dataset.sort === state.sortKey) {
        ind.textContent = state.sortDir === "asc" ? "▲" : "▼";
      } else {
        ind.textContent = "";
      }
    });
  }

  // =========================================================================
  // Side-by-Side Comparison Slots & Matrix (compare.html)
  // =========================================================================
  function toggleCompareGpu(gpuId) {
    const existingIdx = state.compareSlots.indexOf(gpuId);
    if (existingIdx !== -1) {
      state.compareSlots[existingIdx] = null;
      cleanupEmptyExtraSlots();
    } else {
      const emptyIdx = state.compareSlots.indexOf(null);
      if (emptyIdx !== -1) {
        state.compareSlots[emptyIdx] = gpuId;
      } else if (state.compareSlots.length < 4) {
        state.compareSlots.push(gpuId);
      } else {
        state.compareSlots[state.compareSlots.length - 1] = gpuId;
      }
    }
    syncAfterCompareChange();
  }

  function cleanupEmptyExtraSlots() {
    while (state.compareSlots.length > 2 && state.compareSlots[state.compareSlots.length - 1] === null) {
      state.compareSlots.pop();
    }
  }

  function renderCompareSlots() {
    if (!el.compareSlotsWrap) return;

    el.compareSlotsWrap.innerHTML = state.compareSlots
      .map((gpuId, idx) => {
        const gpu = gpuId ? GPU_BY_ID.get(gpuId) : null;
        return `
          <div class="compare-slot-card" data-slot-index="${idx}">
            <div class="slot-header">
              <span class="slot-title">GPU Slot ${idx + 1}</span>
              ${
                gpu || state.compareSlots.length > 2
                  ? `<button type="button" class="slot-remove-btn" data-clear-slot="${idx}" title="Clear or remove slot">✕</button>`
                  : ""
              }
            </div>
            <div class="slot-input-wrap">
              <input
                type="text"
                class="slot-search-input"
                data-slot-input="${idx}"
                value="${gpu ? escapeHtml(gpu.name) : ""}"
                placeholder="Type GPU name (e.g. RTX 4080, RX 9070 XT)..."
                autocomplete="off"
              >
              <div class="slot-dropdown hidden" data-slot-dropdown="${idx}"></div>
            </div>
            <div class="slot-selected-meta">
              ${
                gpu
                  ? `<span><span class="vendor-pill ${gpu.vendor === "NVIDIA" ? "nvidia" : "amd"}">${gpu.vendor}</span> ${escapeHtml(gpu.architecture)} (${escapeHtml(gpu.chip)})</span>
                     <span class="mono">${gpu.memorySizeGB} GB ${escapeHtml(gpu.memoryType)}</span>`
                  : `<span>Type a name above to select GPU</span>`
              }
            </div>
          </div>
        `;
      })
      .join("");

    if (el.addSlotBtn) {
      el.addSlotBtn.disabled = state.compareSlots.length >= 4;
    }
  }

  function renderSlotDropdown(slotIdx, queryText) {
    if (!el.compareSlotsWrap) return;
    const dropdown = el.compareSlotsWrap.querySelector(`[data-slot-dropdown="${slotIdx}"]`);
    if (!dropdown) return;

    const tokens = queryText.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (tokens.length === 0
      ? GPUS.slice().sort((a, b) => b.relPerf - a.relPerf)
      : GPUS.filter((g) => tokens.every((t) => g.searchBlob.includes(t)))
    ).slice(0, 18);

    if (matches.length === 0) {
      dropdown.innerHTML = `<div class="slot-option" style="cursor:default;color:var(--text-muted)">No matching GPUs</div>`;
    } else {
      dropdown.innerHTML = matches
        .map(
          (g) => `
            <button type="button" class="slot-option" data-pick-slot="${slotIdx}" data-pick-gpu="${g.id}">
              <span>
                <span class="vendor-pill ${g.vendor === "NVIDIA" ? "nvidia" : "amd"}">${g.vendor}</span>
                <strong>${escapeHtml(g.name)}</strong>
              </span>
              <span class="slot-option-meta">${g.memorySizeGB}GB • ${g.cores.toLocaleString()}c</span>
            </button>
          `
        )
        .join("");
    }
    dropdown.classList.remove("hidden");
  }

  function renderCompareMatrix() {
    if (!el.compareOutput) return;

    const selectedGpus = getActiveCompareIds().map((id) => GPU_BY_ID.get(id));
    if (selectedGpus.length === 0) {
      el.compareOutput.innerHTML = `
        <div class="empty-state">
          Type a GPU name in any slot above (or pick from the GPU Database) to view specifications side by side.
        </div>
      `;
      return;
    }

    const baseGpu = selectedGpus[0];

    const specRows = [
      { label: "Manufacturer", fn: (g) => g.vendor },
      { label: "Series", fn: (g) => g.seriesLabel },
      { label: "Architecture / Chip", fn: (g) => `${g.architecture} (${g.chip})` },
      { label: "Process Node", fn: (g) => g.processNm },
      { label: "Release Date", fn: (g) => g.releaseDate, mono: true },
      { label: "Bus Interface", fn: (g) => g.busInterface, mono: true, numFn: (g) => (g.busInterface.includes("5.0") ? 5 : 4) * 16 + (g.busInterface.includes("x16") ? 16 : g.busInterface.includes("x8") ? 8 : 4) },
      { label: "GPU Memory Size", fn: (g) => `${g.memorySizeGB} GB`, mono: true, numFn: (g) => g.memorySizeGB, delta: true },
      { label: "Memory Type", fn: (g) => g.memoryType, mono: true },
      { label: "Memory Bus Width", fn: (g) => `${g.memoryBusBits}-bit`, mono: true, numFn: (g) => g.memoryBusBits, delta: true },
      { label: "Memory Speed", fn: (g) => `${g.memoryEffectiveGbps} Gbps (${g.memoryClockMHz} MHz)`, mono: true, numFn: (g) => g.memoryEffectiveGbps },
      { label: "Memory Bandwidth", fn: (g) => `${g.memoryBandwidthGBs.toFixed(1)} GB/s`, mono: true, numFn: (g) => g.memoryBandwidthGBs, delta: true },
      { label: "Cores (Shading Units)", fn: (g) => `${g.cores.toLocaleString()} (${g.coreLabel})`, mono: true, numFn: (g) => g.cores, delta: true },
      { label: "TMUs / ROPs", fn: (g) => `${g.tmus} / ${g.rops}`, mono: true, numFn: (g) => g.tmus + g.rops },
      { label: "RT / AI Accelerators", fn: (g) => `${g.rtCores ?? "—"} RT / ${g.tensorCores ?? "—"} AI`, mono: true },
      { label: "Base / Game Clock", fn: (g) => g.gameClockMHz ? `${g.baseClockMHz} / ${g.gameClockMHz} MHz` : `${g.baseClockMHz} MHz`, mono: true, numFn: (g) => g.gameClockMHz || g.baseClockMHz },
      { label: "Boost Clock Speed", fn: (g) => `${g.boostClockMHz} MHz`, mono: true, numFn: (g) => g.boostClockMHz, delta: true },
      { label: "Theoretical FP32", fn: (g) => `${g.fp32Tflops} TFLOPS`, mono: true, numFn: (g) => g.fp32Tflops, delta: true },
      { label: "Pixel / Texture Rate", fn: (g) => `${g.pixelRateGPix} GP/s • ${g.textureRateGTex} GT/s`, mono: true, numFn: (g) => g.pixelRateGPix },
      { label: "Board Power (TDP)", fn: (g) => `${g.tdpW} W`, mono: true },
      {
        label: "Relative Benchmark",
        fn: (g) => `${formatRelPerf(g)}%`,
        mono: true,
        numFn: (g) => formatRelPerf(g),
        delta: true
      }
    ];

    const headerCells = selectedGpus
      .map(
        (g, idx) => `
          <th>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="vendor-pill ${g.vendor === "NVIDIA" ? "nvidia" : "amd"}">${g.vendor}</span>
              <button type="button" class="gpu-link-btn" data-open-gpu="${g.id}">${escapeHtml(g.name)}</button>
            </div>
            <div class="spec-secondary">${idx === 0 ? "Comparison Baseline" : `Slot ${idx + 1} vs Slot 1`}</div>
          </th>
        `
      )
      .join("");

    const bodyRows = specRows
      .map((row) => {
        let maxVal = null;
        if (row.numFn && selectedGpus.length > 1) {
          const vals = selectedGpus.map(row.numFn);
          if (new Set(vals).size > 1) {
            maxVal = Math.max(...vals);
          }
        }

        const cells = selectedGpus
          .map((g, idx) => {
            const valText = escapeHtml(row.fn(g));
            const numVal = row.numFn ? row.numFn(g) : null;
            const isBest = maxVal !== null && numVal === maxVal;

            let deltaHtml = "";
            if (row.delta && idx > 0 && row.numFn && row.numFn(baseGpu) > 0) {
              const pctDiff = Math.round(((numVal - row.numFn(baseGpu)) / row.numFn(baseGpu)) * 100);
              if (pctDiff !== 0) {
                deltaHtml = `<span class="delta-tag ${pctDiff > 0 ? "pos" : "neg"}">${pctDiff > 0 ? "+" : ""}${pctDiff}%</span>`;
              }
            }

            return `<td class="${row.mono ? "mono" : ""} ${isBest ? "is-best" : ""}">${valText}${deltaHtml}</td>`;
          })
          .join("");

        return `<tr><th>${row.label}</th>${cells}</tr>`;
      })
      .join("");

    const barMetrics = [
      { title: "Relative Gaming Benchmark", unit: "%", getVal: (g) => formatRelPerf(g) },
      { title: "Theoretical FP32 Compute", unit: " TFLOPS", getVal: (g) => g.fp32Tflops },
      { title: "Memory Bandwidth", unit: " GB/s", getVal: (g) => g.memoryBandwidthGBs },
      { title: "GPU Memory (VRAM)", unit: " GB", getVal: (g) => g.memorySizeGB }
    ];

    const barsHtml = barMetrics
      .map((metric) => {
        const maxM = Math.max(...selectedGpus.map(metric.getVal), 1);
        const items = selectedGpus
          .map((g) => {
            const v = metric.getVal(g);
            const w = Math.max(4, Math.round((v / maxM) * 100));
            return `
              <div class="hbar-item">
                <div class="hbar-label-row">
                  <span>${escapeHtml(g.name)}</span>
                  <strong class="mono">${v}${metric.unit}</strong>
                </div>
                <div class="hbar-track">
                  <div class="hbar-fill ${g.vendor === "NVIDIA" ? "nvidia" : "amd"}" style="width:${w}%"></div>
                </div>
              </div>
            `;
          })
          .join("");
        return `<div class="compare-bar-card"><h4>${metric.title}</h4>${items}</div>`;
      })
      .join("");

    el.compareOutput.innerHTML = `
      <div class="compare-matrix-wrap">
        <table class="compare-matrix">
          <thead>
            <tr>
              <th class="spec-col">Specification</th>
              ${headerCells}
            </tr>
          </thead>
          <tbody>
            ${bodyRows}
          </tbody>
        </table>
      </div>
      <div class="compare-bars-grid">
        ${barsHtml}
      </div>
    `;
  }

  function renderStickyTray() {
    if (!el.stickyTray || !el.trayItems) return;

    const ids = getActiveCompareIds();
    if (ids.length === 0) {
      el.stickyTray.classList.add("hidden");
      return;
    }
    el.stickyTray.classList.remove("hidden");
    el.trayItems.innerHTML =
      `<span style="font-size:12px;font-weight:700;opacity:0.8;">Selected to Compare (${ids.length}/4):</span>` +
      ids
        .map((id) => {
          const g = GPU_BY_ID.get(id);
          return `
            <span class="tray-pill">
              ${escapeHtml(g.name)}
              <button type="button" data-toggle-compare="${g.id}" aria-label="Remove ${escapeHtml(g.name)}">✕</button>
            </span>
          `;
        })
        .join("");
  }

  // =========================================================================
  // Relative Benchmark Chart (index.html)
  // =========================================================================
  function populateBaselineSelect() {
    if (!el.benchBaselineSelect) return;
    const sorted = GPUS.slice().sort((a, b) => b.relPerf - a.relPerf);
    el.benchBaselineSelect.innerHTML = sorted
      .map((g) => `<option value="${g.id}" ${g.id === state.benchBaselineId ? "selected" : ""}>${escapeHtml(g.name)}</option>`)
      .join("");
  }

  function renderBenchmarkChart() {
    if (!el.benchmarkChart) return;
    const rows = getFilteredGpus().slice();
    const metric = state.benchMetric;
    el.baselinePickerWrap.classList.toggle("hidden", metric !== "relPerf");

    const getVal = (g) => {
      if (metric === "relPerf") return formatRelPerf(g);
      if (metric === "fp32") return g.fp32Tflops;
      if (metric === "bandwidth") return g.memoryBandwidthGBs;
      return g.boostClockMHz;
    };

    const formatVal = (v) => {
      if (metric === "relPerf") return `${v}%`;
      if (metric === "fp32") return `${v.toFixed(1)} TF`;
      if (metric === "bandwidth") return `${v.toFixed(0)} GB/s`;
      return `${v} MHz`;
    };

    rows.sort((a, b) => getVal(b) - getVal(a));

    if (rows.length === 0) {
      el.benchmarkChart.innerHTML = `<div class="empty-state">No GPUs match your active filters.</div>`;
      return;
    }

    const maxVal = Math.max(...rows.map(getVal), 1);

    el.benchmarkChart.innerHTML = rows
      .map((g) => {
        const val = getVal(g);
        const width = Math.max(3, Math.round((val / maxVal) * 100));
        const isBase = metric === "relPerf" && g.id === state.benchBaselineId;
        return `
          <div class="bench-row ${isBase ? "is-baseline" : ""}">
            <div class="bench-name" data-open-gpu="${g.id}" title="${escapeHtml(g.name)} (${escapeHtml(g.seriesLabel)})">
              ${escapeHtml(g.name)}
            </div>
            <div class="bench-track">
              <div class="bench-fill ${g.vendor === "NVIDIA" ? "nvidia" : "amd"}" style="width:${width}%"></div>
            </div>
            <div class="bench-score">${formatVal(val)}</div>
          </div>
        `;
      })
      .join("");
  }

  // =========================================================================
  // GPU Detail Spec Modal (shared)
  // =========================================================================
  function openGpuModal(gpuId) {
    const g = GPU_BY_ID.get(gpuId);
    if (!g || !el.modal) return;
    state.modalGpuId = gpuId;

    el.modalVendorBadge.textContent = g.vendor;
    el.modalVendorBadge.className = `vendor-pill ${g.vendor === "NVIDIA" ? "nvidia" : "amd"}`;
    el.modalTitle.textContent = g.name;
    el.modalSub.textContent = `${g.seriesLabel} • ${g.architecture} (${g.chip}) • Released ${g.releaseDate}`;

    const isCompared = getActiveCompareIds().includes(g.id);
    el.modalCompareBtn.textContent = isCompared ? "✓ Remove from Compare" : "+ Add to Side-by-Side Compare";

    el.modalBody.innerHTML = `
      <div class="spec-group">
        <h4>Graphics Processor</h4>
        <div class="spec-kv"><span>GPU Name</span><span>${escapeHtml(g.chip)}</span></div>
        <div class="spec-kv"><span>Architecture</span><span>${escapeHtml(g.architecture)}</span></div>
        <div class="spec-kv"><span>Foundry / Process</span><span>${escapeHtml(g.processNm)}</span></div>
        <div class="spec-kv"><span>Bus Interface</span><span>${escapeHtml(g.busInterface)}</span></div>
        <div class="spec-kv"><span>Release Date</span><span>${escapeHtml(g.releaseDate)}</span></div>
      </div>

      <div class="spec-group">
        <h4>Clock Speeds</h4>
        <div class="spec-kv"><span>Base Clock</span><span>${g.baseClockMHz} MHz</span></div>
        ${g.gameClockMHz ? `<div class="spec-kv"><span>Game Clock</span><span>${g.gameClockMHz} MHz</span></div>` : ""}
        <div class="spec-kv"><span>Boost Clock</span><span>${g.boostClockMHz} MHz</span></div>
        <div class="spec-kv"><span>Memory Clock</span><span>${g.memoryClockMHz} MHz</span></div>
        <div class="spec-kv"><span>Effective Memory</span><span>${g.memoryEffectiveGbps} Gbps</span></div>
      </div>

      <div class="spec-group">
        <h4>Memory Configuration</h4>
        <div class="spec-kv"><span>Memory Size</span><span>${g.memorySizeGB} GB</span></div>
        <div class="spec-kv"><span>Memory Type</span><span>${escapeHtml(g.memoryType)}</span></div>
        <div class="spec-kv"><span>Memory Bus</span><span>${g.memoryBusBits}-bit</span></div>
        <div class="spec-kv"><span>Bandwidth</span><span>${g.memoryBandwidthGBs.toFixed(1)} GB/s</span></div>
      </div>

      <div class="spec-group">
        <h4>Render Config &amp; Compute</h4>
        <div class="spec-kv"><span>${escapeHtml(g.coreLabel)}</span><span>${g.cores.toLocaleString()}</span></div>
        <div class="spec-kv"><span>TMUs</span><span>${g.tmus}</span></div>
        <div class="spec-kv"><span>ROPs</span><span>${g.rops}</span></div>
        <div class="spec-kv"><span>RT / AI Units</span><span>${g.rtCores ?? "—"} / ${g.tensorCores ?? "—"}</span></div>
        <div class="spec-kv"><span>FP32 Compute</span><span>${g.fp32Tflops} TFLOPS</span></div>
        <div class="spec-kv"><span>Pixel / Texture Rate</span><span>${g.pixelRateGPix} GP/s • ${g.textureRateGTex} GT/s</span></div>
        <div class="spec-kv"><span>Board TDP</span><span>${g.tdpW} W</span></div>
      </div>
    `;

    el.modal.classList.remove("hidden");
  }

  function closeGpuModal() {
    if (!el.modal) return;
    el.modal.classList.add("hidden");
    state.modalGpuId = null;
  }

  // =========================================================================
  // Sync & Utilities
  // =========================================================================
  function syncAfterCompareChange() {
    persistCompareSlots();
    renderTable();
    renderCompareSlots();
    renderCompareMatrix();
    renderStickyTray();
    if (state.modalGpuId && el.modalCompareBtn) {
      const isCompared = getActiveCompareIds().includes(state.modalGpuId);
      el.modalCompareBtn.textContent = isCompared ? "✓ Remove from Compare" : "+ Add to Side-by-Side Compare";
    }
  }

  function syncAfterFilterChange() {
    renderTable();
    renderBenchmarkChart();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================
  function bindEvents() {
    if (el.themeSwatches) {
      el.themeSwatches.addEventListener("click", (e) => {
        const btn = e.target.closest(".swatch-btn");
        if (!btn) return;
        applyTheme(btn.dataset.themeId);
      });
    }

    // Database filters (index.html)
    if (el.seriesTabs) {
      el.seriesTabs.addEventListener("click", (e) => {
        const tab = e.target.closest(".series-tab");
        if (!tab) return;
        state.series = tab.dataset.series;
        el.seriesTabs.querySelectorAll(".series-tab").forEach((t) => t.classList.toggle("active", t === tab));

        if (state.series.startsWith("RTX")) {
          state.vendor = "NVIDIA";
          el.vendorSelect.value = "NVIDIA";
        } else if (state.series.startsWith("RX")) {
          state.vendor = "AMD";
          el.vendorSelect.value = "AMD";
        } else {
          state.vendor = "ALL";
          el.vendorSelect.value = "ALL";
        }
        syncAfterFilterChange();
      });
    }

    if (el.searchInput) {
      el.searchInput.addEventListener("input", (e) => {
        state.search = e.target.value;
        syncAfterFilterChange();
      });
    }

    if (el.vendorSelect) {
      el.vendorSelect.addEventListener("change", (e) => {
        state.vendor = e.target.value;
        if (state.vendor !== "ALL" && state.series !== "ALL") {
          const isNv = state.series.startsWith("RTX");
          if ((state.vendor === "NVIDIA" && !isNv) || (state.vendor === "AMD" && isNv)) {
            state.series = "ALL";
            el.seriesTabs.querySelectorAll(".series-tab").forEach((t) => t.classList.toggle("active", t.dataset.series === "ALL"));
          }
        }
        syncAfterFilterChange();
      });
    }

    if (el.memorySelect) {
      el.memorySelect.addEventListener("change", (e) => {
        state.memory = e.target.value;
        syncAfterFilterChange();
      });
    }

    if (el.busSelect) {
      el.busSelect.addEventListener("change", (e) => {
        state.bus = e.target.value;
        syncAfterFilterChange();
      });
    }

    if (el.sortSelect) {
      el.sortSelect.addEventListener("change", (e) => {
        const [key, dir] = e.target.value.split("-");
        state.sortKey = key;
        state.sortDir = dir;
        renderTable();
      });
    }

    if (el.gpuTable) {
      el.gpuTable.querySelector("thead").addEventListener("click", (e) => {
        const th = e.target.closest("th[data-sort]");
        if (!th) return;
        const key = th.dataset.sort;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "name" || key === "chip" ? "asc" : "desc";
        }
        const optionVal = `${state.sortKey}-${state.sortDir}`;
        if (el.sortSelect && [...el.sortSelect.options].some((o) => o.value === optionVal)) {
          el.sortSelect.value = optionVal;
        }
        renderTable();
      });
    }

    if (el.resetFiltersBtn) {
      el.resetFiltersBtn.addEventListener("click", () => {
        state.series = "ALL";
        state.vendor = "ALL";
        state.memory = "ALL";
        state.bus = "ALL";
        state.search = "";
        state.sortKey = "relPerf";
        state.sortDir = "desc";
        el.searchInput.value = "";
        el.vendorSelect.value = "ALL";
        el.memorySelect.value = "ALL";
        el.busSelect.value = "ALL";
        el.sortSelect.value = "relPerf-desc";
        el.seriesTabs.querySelectorAll(".series-tab").forEach((t) => t.classList.toggle("active", t.dataset.series === "ALL"));
        syncAfterFilterChange();
      });
    }

    // Global delegated clicks
    document.addEventListener("click", (e) => {
      const openBtn = e.target.closest("[data-open-gpu]");
      if (openBtn) {
        openGpuModal(openBtn.dataset.openGpu);
        return;
      }

      const toggleBtn = e.target.closest("[data-toggle-compare]");
      if (toggleBtn) {
        toggleCompareGpu(toggleBtn.dataset.toggleCompare);
        return;
      }

      const presetBtn = e.target.closest("[data-preset]");
      if (presetBtn) {
        const ids = presetBtn.dataset.preset.split(",").filter((id) => GPU_BY_ID.has(id));
        if (ids.length >= 2) {
          state.compareSlots = ids;
          syncAfterCompareChange();
        }
        return;
      }

      if (el.compareSlotsWrap && !e.target.closest(".slot-input-wrap")) {
        el.compareSlotsWrap.querySelectorAll(".slot-dropdown").forEach((d) => d.classList.add("hidden"));
      }
    });

    // Compare page slot interactions (compare.html)
    if (el.compareSlotsWrap) {
      el.compareSlotsWrap.addEventListener("focusin", (e) => {
        const input = e.target.closest("[data-slot-input]");
        if (!input) return;
        input.select();
        renderSlotDropdown(Number(input.dataset.slotInput), "");
      });

      el.compareSlotsWrap.addEventListener("input", (e) => {
        const input = e.target.closest("[data-slot-input]");
        if (!input) return;
        renderSlotDropdown(Number(input.dataset.slotInput), input.value);
      });

      el.compareSlotsWrap.addEventListener("keydown", (e) => {
        const input = e.target.closest("[data-slot-input]");
        if (!input) return;
        if (e.key === "Enter") {
          const slotIdx = Number(input.dataset.slotInput);
          const dropdown = el.compareSlotsWrap.querySelector(`[data-slot-dropdown="${slotIdx}"]`);
          const firstOpt = dropdown ? dropdown.querySelector("[data-pick-gpu]") : null;
          if (firstOpt) {
            state.compareSlots[slotIdx] = firstOpt.dataset.pickGpu;
            syncAfterCompareChange();
          }
        } else if (e.key === "Escape") {
          const dropdown = el.compareSlotsWrap.querySelector(`[data-slot-dropdown="${input.dataset.slotInput}"]`);
          if (dropdown) dropdown.classList.add("hidden");
        }
      });

      el.compareSlotsWrap.addEventListener("click", (e) => {
        const pickOpt = e.target.closest("[data-pick-gpu]");
        if (pickOpt) {
          const slotIdx = Number(pickOpt.dataset.pickSlot);
          state.compareSlots[slotIdx] = pickOpt.dataset.pickGpu;
          syncAfterCompareChange();
          return;
        }

        const clearBtn = e.target.closest("[data-clear-slot]");
        if (clearBtn) {
          const slotIdx = Number(clearBtn.dataset.clearSlot);
          if (state.compareSlots.length > 2) {
            state.compareSlots.splice(slotIdx, 1);
          } else {
            state.compareSlots[slotIdx] = null;
          }
          syncAfterCompareChange();
        }
      });
    }

    if (el.addSlotBtn) {
      el.addSlotBtn.addEventListener("click", () => {
        if (state.compareSlots.length < 4) {
          state.compareSlots.push(null);
          renderCompareSlots();
          const newInput = el.compareSlotsWrap.querySelector(`[data-slot-input="${state.compareSlots.length - 1}"]`);
          if (newInput) newInput.focus();
        }
      });
    }

    if (el.clearCompareBtn) {
      el.clearCompareBtn.addEventListener("click", () => {
        state.compareSlots = [null, null];
        syncAfterCompareChange();
      });
    }

    // Benchmark controls (index.html)
    if (el.benchMetricSelect) {
      el.benchMetricSelect.addEventListener("change", (e) => {
        state.benchMetric = e.target.value;
        renderBenchmarkChart();
      });
    }

    if (el.benchBaselineSelect) {
      el.benchBaselineSelect.addEventListener("change", (e) => {
        state.benchBaselineId = e.target.value;
        renderTable();
        renderCompareMatrix();
        renderBenchmarkChart();
      });
    }

    // Modal controls (shared)
    if (el.modalBackdrop) el.modalBackdrop.addEventListener("click", closeGpuModal);
    if (el.modalCloseBtn) el.modalCloseBtn.addEventListener("click", closeGpuModal);
    if (el.modalCloseFooter) el.modalCloseFooter.addEventListener("click", closeGpuModal);
    if (el.modalCompareBtn) {
      el.modalCompareBtn.addEventListener("click", () => {
        if (state.modalGpuId) toggleCompareGpu(state.modalGpuId);
      });
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && el.modal && !el.modal.classList.contains("hidden")) {
        closeGpuModal();
      }
    });
  }

  // =========================================================================
  // Init
  // =========================================================================
  function init() {
    applyTheme(state.theme);
    populateBaselineSelect();
    bindEvents();
    syncAfterFilterChange();
    syncAfterCompareChange();
  }

  init();
})();
