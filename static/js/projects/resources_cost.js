// resources_cost.js — Resource Types & Rates Editor + Cost Estimation Engine & Tables (P6)

(function () {
  'use strict';

  const CostUI = {
    viewMode: 'by_l1', // 'by_l1' | 'by_resource' | 'both'
  };

  function initResourcesAndCost() {
    const btnAdd = document.getElementById('btnAddResourceType');
    if (btnAdd) {
      btnAdd.addEventListener('click', handleAddResourceType);
    }

    const btnAddNre = document.getElementById('btnAddNreCost');
    if (btnAddNre) {
      btnAddNre.addEventListener('click', handleAddNreCost);
    }

    const nreNewAmt = document.getElementById('nreNewAmount');
    if (nreNewAmt) {
      nreNewAmt.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const val = evaluateAmountExpr(nreNewAmt.value);
          if (!isNaN(val) && val >= 0) {
            nreNewAmt.value = String(val);
          }
          handleAddNreCost();
        }
      });
    }

    const chkNre = document.getElementById('chkIncludeNre');
    if (chkNre) {
      chkNre.addEventListener('change', () => {
        if (!ProjectStore.data || !ProjectStore.data.project) return;
        if (!ProjectStore.data.project.export_settings) {
          ProjectStore.data.project.export_settings = {};
        }
        ProjectStore.data.project.export_settings.include_nre_in_total = chkNre.checked;
        setDirty(true);
        renderCostPanel();
      });
    }

    const modeBtns = document.querySelectorAll('[data-cost-view]');
    modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        CostUI.viewMode = btn.dataset.costView;
        if (ProjectStore.data && ProjectStore.data.project) {
          if (!ProjectStore.data.project.export_settings) {
            ProjectStore.data.project.export_settings = {};
          }
          ProjectStore.data.project.export_settings.cost_view_mode = CostUI.viewMode;
          setDirty(true);
        }
        updateCostViewButtons();
        renderCostPanel();
      });
    });
    updateCostViewButtons();
  }

  function syncFromStore() {
    const saved = ProjectStore.data?.project?.export_settings?.cost_view_mode || 'by_l1';
    CostUI.viewMode = ['by_l1', 'by_resource', 'both'].includes(saved) ? saved : 'by_l1';
    updateCostViewButtons();
  }

  function updateCostViewButtons() {
    document.querySelectorAll('[data-cost-view]').forEach((btn) => {
      btn.classList.toggle('btn--primary', btn.dataset.costView === CostUI.viewMode);
      btn.classList.toggle('btn--ghost', btn.dataset.costView !== CostUI.viewMode);
    });
  }

  // ── Pure Cost Calculation Engine (also reused by P7 Export) ────────────
  function computeCostSummary(projectData, schedule) {
    const project = projectData.project || {};
    const tasks = projectData.tasks || [];
    const resourceTypes = projectData.resource_types || [];
    const daysPerMonth = Math.max(1, parseFloat(project.days_per_month) || 22);
    const currency = project.currency || 'USD';

    const resMap = new Map();
    resourceTypes.forEach((r) => resMap.set(r.id, r));

    // Find Level-1 ancestor for any task
    const taskMap = new Map();
    tasks.forEach((t) => taskMap.set(t.id, t));

    function getLevel1Task(task) {
      let cur = task;
      const seen = new Set([cur.id]);
      while (cur.parent_id !== null && cur.parent_id !== undefined && taskMap.has(cur.parent_id) && !seen.has(cur.parent_id)) {
        cur = taskMap.get(cur.parent_id);
        seen.add(cur.id);
      }
      return cur;
    }

    // Collect ordered Level-1 tasks
    const l1Tasks = tasks.filter((t) => {
      const m = schedule.meta.get(t.id);
      return m && m.level === 1;
    });

    const l1GroupsMap = new Map();
    l1Tasks.forEach((t) => {
      const r = schedule.results.get(t.id);
      l1GroupsMap.set(t.id, {
        l1Id: t.id,
        wbs: r ? r.wbs : '',
        name: t.name || '',
        rolesMap: new Map(), // roleKey -> { resId, name, unit, rate, personDays, effort, cost }
        subtotalCost: 0,
        subtotalPersonDays: 0,
      });
    });

    const byRoleMap = new Map(); // roleKey -> { resId, name, unit, rate, personDays, effort, cost }
    let totalCost = 0;
    let totalPersonDays = 0;
    let unassignedCount = 0;

    function addRoleBucket(map, resObj, personDays) {
      const key = resObj ? `R_${resObj.id}` : 'UNASSIGNED';
      if (!map.has(key)) {
        map.set(key, {
          resId: resObj ? resObj.id : null,
          name: resObj ? resObj.name : window.PT.cost_unassigned,
          unit: resObj ? resObj.unit : 'day',
          rate: resObj ? (parseFloat(resObj.rate) || 0) : 0,
          isUnassigned: !resObj,
          personDays: 0,
          effort: 0,
          cost: 0,
        });
      }
      const b = map.get(key);
      b.personDays += personDays;
      b.effort = b.unit === 'month' ? (b.personDays / daysPerMonth) : b.personDays;
      b.cost = b.effort * b.rate;
      return b;
    }

    for (const t of tasks) {
      const r = schedule.results.get(t.id);
      if (!r || r.isSummary) continue;
      // Q9: Milestones do not count toward effort or cost
      if (t.is_milestone) continue;

      const units = parseFloat(t.units);
      const effectiveUnits = Number.isFinite(units) && units >= 0 ? units : 1.0;
      const personDays = r.duration * effectiveUnits;
      const resObj = t.resource_type_id ? resMap.get(t.resource_type_id) || null : null;

      if (!resObj) unassignedCount++;

      const l1 = getLevel1Task(t);
      const grp = l1GroupsMap.get(l1.id);
      if (grp) {
        addRoleBucket(grp.rolesMap, resObj, personDays);
        grp.subtotalPersonDays += personDays;
      }

      addRoleBucket(byRoleMap, resObj, personDays);
      totalPersonDays += personDays;
    }

    // Finalize group subtotals and role arrays
    const byL1 = [];
    for (const grp of l1GroupsMap.values()) {
      const items = Array.from(grp.rolesMap.values());
      grp.subtotalCost = items.reduce((acc, it) => acc + it.cost, 0);
      byL1.push({
        l1Id: grp.l1Id,
        wbs: grp.wbs,
        name: grp.name,
        items,
        subtotalCost: grp.subtotalCost,
        subtotalPersonDays: grp.subtotalPersonDays,
      });
    }

    const byResource = Array.from(byRoleMap.values());
    const laborCost = byResource.reduce((acc, it) => acc + it.cost, 0);

    const nreItems = (projectData.nre_costs || []).map((nc) => ({
      id: nc.id,
      category: nc.category || '',
      amount: parseFloat(nc.amount) || 0,
      note: nc.note || '',
    }));
    const nreTotal = nreItems.reduce((acc, it) => acc + it.amount, 0);
    const includeNre = project.export_settings?.include_nre_in_total !== false;

    totalCost = laborCost + (includeNre ? nreTotal : 0);
    byResource.forEach((it) => {
      it.sharePct = totalCost > 0 ? (it.cost / totalCost) * 100 : 0;
    });

    return {
      currency,
      daysPerMonth,
      laborCost,
      nreItems,
      nreTotal,
      includeNre,
      totalCost,
      totalPersonDays,
      totalPersonMonths: totalPersonDays / daysPerMonth,
      unassignedCount,
      byL1,
      byResource,
    };
  }

  // ── Resource Types Editor (Tab 4) ──────────────────────────────────────
  function handleAddResourceType() {
    if (!ProjectStore.data) return;
    const nameEl = document.getElementById('resNewName');
    const unitEl = document.getElementById('resNewUnit');
    const rateEl = document.getElementById('resNewRate');
    const noteEl = document.getElementById('resNewNote');

    const name = nameEl.value.trim();
    const unit = unitEl.value === 'day' ? 'day' : 'month';
    const rate = parseFloat(rateEl.value);
    const note = noteEl.value.trim();

    if (!name) {
      showToast(window.PT.res_name_required, true);
      nameEl.focus();
      return;
    }
    if (isNaN(rate) || rate < 0) {
      showToast(window.PT.invalid_data, true);
      rateEl.focus();
      return;
    }

    ProjectStore.data.resource_types.push({
      id: ProjectStore.nextTempId(),
      name,
      unit,
      rate,
      note,
    });

    nameEl.value = '';
    rateEl.value = '';
    noteEl.value = '';
    nameEl.focus();

    setDirty(true);
    renderResourcesPanel();
    if (window.ProjectWBS) window.ProjectWBS.recomputeAndRender();
    renderCostPanel();
  }

  function renderResourcesPanel() {
    const tbody = document.getElementById('resourcesTbody');
    const currLabel = document.getElementById('resCurrencyLabel');
    if (!tbody || !ProjectStore.data) return;

    const currency = ProjectStore.data.project?.currency || 'USD';
    if (currLabel) currLabel.textContent = currency;

    const list = ProjectStore.data.resource_types || [];
    const tasks = ProjectStore.data.tasks || [];

    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding:28px">${escapeHtml(window.PT.res_empty)}</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((r, idx) => {
      const usedCount = tasks.filter((t) => t.resource_type_id === r.id).length;
      return `
        <tr data-res-idx="${idx}">
          <td>
            <input type="text" class="wbs-cell-input" data-res-field="name" value="${escapeHtml(r.name)}">
          </td>
          <td style="width:130px">
            <select class="wbs-cell-select" data-res-field="unit">
              <option value="month" ${r.unit === 'month' ? 'selected' : ''}>${escapeHtml(window.PT.res_unit_month)}</option>
              <option value="day" ${r.unit === 'day' ? 'selected' : ''}>${escapeHtml(window.PT.res_unit_day)}</option>
            </select>
          </td>
          <td style="width:150px">
            <input type="number" class="wbs-cell-input wbs-num-input" data-res-field="rate" min="0" step="any" value="${r.rate}">
          </td>
          <td>
            <input type="text" class="wbs-cell-input" data-res-field="note" value="${escapeHtml(r.note || '')}" placeholder="—">
          </td>
          <td style="width:90px;text-align:center;color:var(--text2);font-size:12.5px">${usedCount}</td>
          <td style="width:76px;text-align:right">
            <button type="button" class="btn btn--danger btn--sm" data-res-del="${idx}">&times;</button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-res-field]').forEach((el) => {
      const tr = el.closest('tr');
      const idx = parseInt(tr.dataset.resIdx, 10);
      const field = el.dataset.resField;
      const evt = field === 'unit' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        const item = ProjectStore.data.resource_types[idx];
        if (!item) return;
        if (field === 'rate') {
          const val = parseFloat(el.value);
          if (isNaN(val) || val < 0) return;
          item.rate = val;
        } else {
          item[field] = el.value;
        }
        setDirty(true);
        if (field === 'name' && window.ProjectWBS) {
          window.ProjectWBS.recomputeAndRender();
        }
        renderCostPanel();
      });
    });

    tbody.querySelectorAll('[data-res-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.resDel, 10);
        deleteResourceType(idx);
      });
    });
  }

  function deleteResourceType(idx) {
    const list = ProjectStore.data?.resource_types;
    if (!list || !list[idx]) return;
    const item = list[idx];
    const usedTasks = (ProjectStore.data.tasks || []).filter((t) => t.resource_type_id === item.id);

    if (usedTasks.length > 0) {
      const msg = window.PT.res_confirm_delete_used
        .replace('{n}', usedTasks.length)
        .replace('{name}', item.name);
      if (!confirm(msg)) return;
      usedTasks.forEach((t) => { t.resource_type_id = null; });
    }

    list.splice(idx, 1);
    setDirty(true);
    renderResourcesPanel();
    if (window.ProjectWBS) window.ProjectWBS.recomputeAndRender();
    renderCostPanel();
  }

  // ── Safe Arithmetic Formula Evaluator (e.g. "5000", "=1000*5 + 300") ───
  function evaluateAmountExpr(raw) {
    let s = String(raw ?? '').trim();
    if (!s) return NaN;
    // Normalize common full-width characters from CJK IME
    s = s
      .replace(/＝/g, '=')
      .replace(/＋/g, '+')
      .replace(/－/g, '-')
      .replace(/[×＊]/g, '*')
      .replace(/[÷／]/g, '/')
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .replace(/,/g, '');
    if (s.startsWith('=')) {
      s = s.slice(1).trim();
    }
    if (!s) return NaN;

    // Tokenize numbers and operators (+ - * / ( ))
    const tokens = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if ('+-*/()'.includes(ch)) {
        tokens.push({ type: 'op', val: ch });
        i++;
        continue;
      }
      if (/[0-9.]/.test(ch)) {
        let numStr = '';
        let dots = 0;
        while (i < s.length && /[0-9.]/.test(s[i])) {
          if (s[i] === '.') dots++;
          numStr += s[i++];
        }
        if (dots > 1 || numStr === '.') return NaN;
        tokens.push({ type: 'num', val: parseFloat(numStr) });
        continue;
      }
      return NaN; // Disallowed character
    }
    if (tokens.length === 0) return NaN;

    let pos = 0;
    function peek() { return tokens[pos] || null; }
    function consume() { return tokens[pos++]; }

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().type === 'op' && (peek().val === '+' || peek().val === '-')) {
        const op = consume().val;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parseFactor();
      while (peek() && peek().type === 'op' && (peek().val === '*' || peek().val === '/')) {
        const op = consume().val;
        const right = parseFactor();
        if (op === '/' && right === 0) return NaN;
        left = op === '*' ? left * right : left / right;
      }
      return left;
    }

    function parseFactor() {
      const tok = peek();
      if (!tok) return NaN;
      if (tok.type === 'op' && (tok.val === '+' || tok.val === '-')) {
        consume();
        const v = parseFactor();
        return tok.val === '-' ? -v : v;
      }
      if (tok.type === 'op' && tok.val === '(') {
        consume();
        const v = parseExpr();
        if (!peek() || peek().type !== 'op' || peek().val !== ')') return NaN;
        consume();
        return v;
      }
      if (tok.type === 'num') {
        consume();
        return tok.val;
      }
      return NaN;
    }

    const result = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(result)) return NaN;
    return Math.round(result * 100) / 100;
  }

  // ── Other NRE Costs Editor (Tab 5) ─────────────────────────────────────
  function handleAddNreCost() {
    if (!ProjectStore.data) return;
    if (!Array.isArray(ProjectStore.data.nre_costs)) {
      ProjectStore.data.nre_costs = [];
    }
    const catEl = document.getElementById('nreNewCategory');
    const amtEl = document.getElementById('nreNewAmount');
    const noteEl = document.getElementById('nreNewNote');

    const category = catEl.value.trim();
    const amount = evaluateAmountExpr(amtEl.value);
    const note = noteEl.value.trim();

    if (!category) {
      showToast(window.PT.nre_category_required, true);
      catEl.focus();
      return;
    }
    if (isNaN(amount) || amount < 0) {
      showToast(window.PT.invalid_data, true);
      amtEl.focus();
      return;
    }

    ProjectStore.data.nre_costs.push({
      id: ProjectStore.nextTempId(),
      category,
      amount,
      note,
    });

    catEl.value = '';
    amtEl.value = '';
    noteEl.value = '';
    catEl.focus();

    setDirty(true);
    renderCostPanel();
  }

  function renderNrePanel(currency) {
    const tbody = document.getElementById('nreCostsTbody');
    const currLbl = document.getElementById('nreCurrencyLabel');
    const chk = document.getElementById('chkIncludeNre');
    if (currLbl) currLbl.textContent = currency;
    if (chk && ProjectStore.data?.project) {
      chk.checked = ProjectStore.data.project.export_settings?.include_nre_in_total !== false;
    }
    if (!tbody || !ProjectStore.data) return;

    const list = ProjectStore.data.nre_costs || [];
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted" style="padding:20px">${escapeHtml(window.PT.nre_empty)}</td></tr>`;
      return;
    }

    let nreSum = 0;
    const rows = list.map((nc, idx) => {
      nreSum += parseFloat(nc.amount) || 0;
      return `
        <tr data-nre-idx="${idx}">
          <td>
            <input type="text" class="wbs-cell-input" data-nre-field="category" list="nreCategorySuggestions" value="${escapeHtml(nc.category)}">
          </td>
          <td style="width:160px">
            <input type="text" inputmode="decimal" class="wbs-cell-input wbs-num-input" style="text-align:right" data-nre-field="amount" value="${nc.amount}">
          </td>
          <td>
            <input type="text" class="wbs-cell-input" data-nre-field="note" value="${escapeHtml(nc.note || '')}" placeholder="—">
          </td>
          <td style="width:70px;text-align:right">
            <button type="button" class="btn btn--danger btn--sm" data-nre-del="${idx}">&times;</button>
          </td>
        </tr>
      `;
    });

    rows.push(`
      <tr class="cost-subtotal-row">
        <td style="font-weight:700">${escapeHtml(window.PT.nre_subtotal)}</td>
        <td style="text-align:right;font-weight:700">${escapeHtml(fmtMoney(nreSum, currency))}</td>
        <td colspan="2"></td>
      </tr>
    `);

    tbody.innerHTML = rows.join('');

    tbody.querySelectorAll('[data-nre-field]').forEach((el) => {
      const tr = el.closest('tr');
      const idx = parseInt(tr.dataset.nreIdx, 10);
      const field = el.dataset.nreField;
      el.addEventListener('input', () => {
        const item = ProjectStore.data.nre_costs[idx];
        if (!item) return;
        if (field === 'amount') {
          const val = evaluateAmountExpr(el.value);
          if (isNaN(val) || val < 0) return;
          item.amount = val;
        } else {
          item[field] = el.value;
        }
        setDirty(true);
        // Refresh KPI & summary tables without losing focus inside NRE input
        refreshCostSummariesOnly();
      });

      if (field === 'amount') {
        const commitAmount = () => {
          const item = ProjectStore.data.nre_costs[idx];
          if (!item) return;
          const val = evaluateAmountExpr(el.value);
          if (isNaN(val) || val < 0) {
            showToast(window.PT.invalid_data, true);
            el.value = String(item.amount ?? 0);
            return;
          }
          item.amount = val;
          el.value = String(val);
          setDirty(true);
          refreshCostSummariesOnly();
        };
        el.addEventListener('change', commitAmount);
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitAmount();
            el.blur();
          }
        });
      }
    });

    tbody.querySelectorAll('[data-nre-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.nreDel, 10);
        ProjectStore.data.nre_costs.splice(idx, 1);
        setDirty(true);
        renderCostPanel();
      });
    });
  }

  // ── Cost Estimation Tables (Tab 5) ─────────────────────────────────────
  function fmtMoney(val, currency) {
    const rounded = Math.round(val * 100) / 100;
    const str = rounded.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    return `${currency} ${str}`;
  }

  function fmtNum(val) {
    const rounded = Math.round(val * 100) / 100;
    return rounded.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function refreshCostSummariesOnly() {
    if (!ProjectStore.data || !ProjectStore.schedule) return;
    const summary = computeCostSummary(ProjectStore.data, ProjectStore.schedule);
    ProjectStore.costSummary = summary;

    // Update NRE subtotal cell if visible
    const nreSubCell = document.querySelector('#nreCostsTbody .cost-subtotal-row td:nth-child(2)');
    if (nreSubCell) {
      nreSubCell.textContent = fmtMoney(summary.nreTotal, summary.currency);
    }

    // Top KPI cards
    const kpiEl = document.getElementById('costKpiGrid');
    if (kpiEl) {
      const breakdownSub = (summary.includeNre && summary.nreTotal > 0)
        ? `<div class="cost-kpi-sub">${escapeHtml(window.PT.nre_kpi_breakdown.replace('{labor}', fmtMoney(summary.laborCost, summary.currency)).replace('{nre}', fmtMoney(summary.nreTotal, summary.currency)))}</div>`
        : '';
      kpiEl.innerHTML = `
        <div class="cost-kpi-card">
          <div class="cost-kpi-label">${escapeHtml(window.PT.cost_total_project)}</div>
          <div class="cost-kpi-val" style="color:var(--accent)">${escapeHtml(fmtMoney(summary.totalCost, summary.currency))}</div>
          ${breakdownSub}
        </div>
        <div class="cost-kpi-card">
          <div class="cost-kpi-label">${escapeHtml(window.PT.cost_total_days)}</div>
          <div class="cost-kpi-val">${fmtNum(summary.totalPersonDays)} <span class="cost-kpi-unit">${escapeHtml(window.PT.res_unit_day)}</span></div>
        </div>
        <div class="cost-kpi-card">
          <div class="cost-kpi-label">${escapeHtml(window.PT.cost_total_months)}</div>
          <div class="cost-kpi-val">${fmtNum(summary.totalPersonMonths)} <span class="cost-kpi-unit">${escapeHtml(window.PT.res_unit_month)}</span></div>
          <div class="cost-kpi-sub">${escapeHtml(window.PT.cost_dpm_note.replace('{d}', summary.daysPerMonth))}</div>
        </div>
        <div class="cost-kpi-card">
          <div class="cost-kpi-label">${escapeHtml(window.PT.cost_unassigned_tasks)}</div>
          <div class="cost-kpi-val" style="color:${summary.unassignedCount > 0 ? '#f5b95b' : 'var(--success)'}">${summary.unassignedCount}</div>
        </div>
      `;
    }

    const secL1 = document.getElementById('costSectionL1');
    const secRole = document.getElementById('costSectionRole');
    if (secL1) secL1.hidden = CostUI.viewMode === 'by_resource';
    if (secRole) secRole.hidden = CostUI.viewMode === 'by_l1';

    renderCostByL1(summary);
    renderCostByResource(summary);
  }

  function renderCostPanel() {
    if (!ProjectStore.data || !ProjectStore.schedule) return;
    const currency = ProjectStore.data.project?.currency || 'USD';
    renderNrePanel(currency);
    refreshCostSummariesOnly();
  }

  function renderCostByL1(summary) {
    const tbody = document.getElementById('costByL1Tbody');
    if (!tbody) return;

    const nonEmptyGroups = summary.byL1.filter((g) => g.items.length > 0);
    const showNre = summary.includeNre && summary.nreItems.length > 0;
    if (nonEmptyGroups.length === 0 && !showNre) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding:28px">${escapeHtml(window.PT.cost_empty)}</td></tr>`;
      return;
    }

    const rows = [];
    for (const grp of nonEmptyGroups) {
      grp.items.forEach((it, idx) => {
        const unitLabel = it.unit === 'month' ? window.PT.res_unit_month : window.PT.res_unit_day;
        const l1Cell = idx === 0
          ? `<td rowspan="${grp.items.length + 1}" class="cost-l1-cell"><span class="cost-l1-wbs">${escapeHtml(grp.wbs)}</span> ${escapeHtml(grp.name)}</td>`
          : '';
        rows.push(`
          <tr class="${it.isUnassigned ? 'cost-row-unassigned' : ''}">
            ${l1Cell}
            <td>${escapeHtml(it.name)}</td>
            <td style="text-align:right">${fmtNum(it.effort)}</td>
            <td style="text-align:center">${escapeHtml(unitLabel)}</td>
            <td style="text-align:right">${it.isUnassigned ? '—' : escapeHtml(fmtMoney(it.rate, summary.currency))}</td>
            <td style="text-align:right;font-weight:600">${escapeHtml(fmtMoney(it.cost, summary.currency))}</td>
          </tr>
        `);
      });
      rows.push(`
        <tr class="cost-subtotal-row">
          <td colspan="4" style="text-align:right;font-weight:600">${escapeHtml(window.PT.cost_subtotal)}</td>
          <td style="text-align:right;font-weight:700">${escapeHtml(fmtMoney(grp.subtotalCost, summary.currency))}</td>
        </tr>
      `);
    }

    if (showNre) {
      summary.nreItems.forEach((nc, idx) => {
        const l1Cell = idx === 0
          ? `<td rowspan="${summary.nreItems.length + 1}" class="cost-l1-cell">${escapeHtml(window.PT.nre_label)}</td>`
          : '';
        rows.push(`
          <tr>
            ${l1Cell}
            <td>${escapeHtml(nc.category)}</td>
            <td style="text-align:right;color:var(--text3)">—</td>
            <td style="text-align:center;color:var(--text3)">—</td>
            <td style="text-align:right;color:var(--text2);font-size:12px">${escapeHtml(nc.note || '—')}</td>
            <td style="text-align:right;font-weight:600">${escapeHtml(fmtMoney(nc.amount, summary.currency))}</td>
          </tr>
        `);
      });
      rows.push(`
        <tr class="cost-subtotal-row">
          <td colspan="4" style="text-align:right;font-weight:600">${escapeHtml(window.PT.cost_subtotal)}</td>
          <td style="text-align:right;font-weight:700">${escapeHtml(fmtMoney(summary.nreTotal, summary.currency))}</td>
        </tr>
      `);
    }

    rows.push(`
      <tr class="cost-grandtotal-row">
        <td colspan="5" style="text-align:right;font-weight:700">${escapeHtml(window.PT.cost_grand_total)}</td>
        <td style="text-align:right;font-weight:700;font-size:15px">${escapeHtml(fmtMoney(summary.totalCost, summary.currency))}</td>
      </tr>
    `);

    tbody.innerHTML = rows.join('');
  }

  function renderCostByResource(summary) {
    const tbody = document.getElementById('costByRoleTbody');
    if (!tbody) return;

    const showNre = summary.includeNre && summary.nreTotal > 0;
    if (summary.byResource.length === 0 && !showNre) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding:28px">${escapeHtml(window.PT.cost_empty)}</td></tr>`;
      return;
    }

    const rows = summary.byResource.map((it) => {
      const unitLabel = it.unit === 'month' ? window.PT.res_unit_month : window.PT.res_unit_day;
      const pctStr = `${Math.round(it.sharePct * 10) / 10}%`;
      const barW = Math.min(100, Math.round(it.sharePct));
      return `
        <tr class="${it.isUnassigned ? 'cost-row-unassigned' : ''}">
          <td style="font-weight:600">${escapeHtml(it.name)}</td>
          <td style="text-align:right">${fmtNum(it.effort)}</td>
          <td style="text-align:center">${escapeHtml(unitLabel)}</td>
          <td style="text-align:right">${it.isUnassigned ? '—' : escapeHtml(fmtMoney(it.rate, summary.currency))}</td>
          <td style="text-align:right;font-weight:600">${escapeHtml(fmtMoney(it.cost, summary.currency))}</td>
          <td style="width:160px">
            <div class="cost-share-wrap">
              <div class="cost-share-bar"><div class="cost-share-fill" style="width:${barW}%"></div></div>
              <span class="cost-share-pct">${pctStr}</span>
            </div>
          </td>
        </tr>
      `;
    });

    if (showNre) {
      const nreShare = summary.totalCost > 0 ? (summary.nreTotal / summary.totalCost) * 100 : 0;
      const pctStr = `${Math.round(nreShare * 10) / 10}%`;
      const barW = Math.min(100, Math.round(nreShare));
      rows.push(`
        <tr>
          <td style="font-weight:600;color:#7dd9a8">${escapeHtml(window.PT.nre_label)}</td>
          <td style="text-align:right;color:var(--text3)">—</td>
          <td style="text-align:center;color:var(--text3)">—</td>
          <td style="text-align:right;color:var(--text3)">—</td>
          <td style="text-align:right;font-weight:600">${escapeHtml(fmtMoney(summary.nreTotal, summary.currency))}</td>
          <td style="width:160px">
            <div class="cost-share-wrap">
              <div class="cost-share-bar"><div class="cost-share-fill" style="width:${barW}%;background:var(--success)"></div></div>
              <span class="cost-share-pct">${pctStr}</span>
            </div>
          </td>
        </tr>
      `);
    }

    rows.push(`
      <tr class="cost-grandtotal-row">
        <td colspan="4" style="text-align:right;font-weight:700">${escapeHtml(window.PT.cost_grand_total)}</td>
        <td style="text-align:right;font-weight:700;font-size:15px">${escapeHtml(fmtMoney(summary.totalCost, summary.currency))}</td>
        <td style="font-weight:700;text-align:right">${summary.totalCost > 0 ? '100%' : '0%'}</td>
      </tr>
    `);

    tbody.innerHTML = rows.join('');
  }

  window.ProjectCost = {
    init: initResourcesAndCost,
    syncFromStore,
    computeCostSummary,
    renderResources: renderResourcesPanel,
    renderCost: renderCostPanel,
  };
})();
