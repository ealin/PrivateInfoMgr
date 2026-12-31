// export.js — Export Settings (Page Setup) Dialog + Excel / PDF / ZIP Export (P7)

(function () {
  'use strict';

  let pendingPdfExport = null; // { kind, payload }

  function initExport() {
    const btnSettings = document.getElementById('btnExportSettings');
    const btnGanttImg = document.getElementById('btnExportGanttImg');
    const btnExcel = document.getElementById('btnExportExcel');
    const btnPreviewPdf = document.getElementById('btnPreviewPdf');
    const btnPdf = document.getElementById('btnExportPdf');
    const btnAll = document.getElementById('btnExportAll');

    if (btnSettings) btnSettings.addEventListener('click', openExportSettingsModal);
    if (btnGanttImg) {
      btnGanttImg.addEventListener('click', () => {
        if (window.ProjectGantt) window.ProjectGantt.exportImage();
      });
    }
    if (btnExcel) btnExcel.addEventListener('click', () => triggerExport('xlsx'));
    if (btnPreviewPdf) btnPreviewPdf.addEventListener('click', () => triggerExport('pdf_preview'));
    if (btnPdf) btnPdf.addEventListener('click', () => triggerExport('pdf'));
    if (btnAll) btnAll.addEventListener('click', () => triggerExport('all'));

    // Modal controls
    const btnClose = document.getElementById('btnExpModalClose');
    const btnCancel = document.getElementById('btnExpModalCancel');
    const btnApply = document.getElementById('btnExpModalApply');
    const btnApplyPdf = document.getElementById('btnExpModalPdf');
    const btnApplyAll = document.getElementById('btnExpModalAll');

    if (btnClose) btnClose.addEventListener('click', closeExportSettingsModal);
    if (btnCancel) btnCancel.addEventListener('click', closeExportSettingsModal);
    if (btnApply) {
      btnApply.addEventListener('click', () => {
        applySettingsFromModal();
        closeExportSettingsModal();
        showToast(window.PT.exp_settings_applied, false);
      });
    }
    if (btnApplyPdf) {
      btnApplyPdf.addEventListener('click', () => {
        applySettingsFromModal();
        closeExportSettingsModal();
        triggerExport('pdf');
      });
    }
    if (btnApplyAll) {
      btnApplyAll.addEventListener('click', () => {
        applySettingsFromModal();
        closeExportSettingsModal();
        triggerExport('all');
      });
    }

    // Dynamic visibility for conditional controls in modal
    const fitSel = document.getElementById('expGanttFitMode');
    if (fitSel) fitSel.addEventListener('change', syncModalConditionalFields);
    const rangeSel = document.getElementById('expDateRangeMode');
    if (rangeSel) rangeSel.addEventListener('change', syncModalConditionalFields);

    // PDF Cost Choice Modal controls (direct click handler preserves browser user gesture -> no popup block!)
    const modalCost = document.getElementById('modalPdfCostChoice');
    const btnCostClose = document.getElementById('btnPdfCostClose');
    const btnCostFull = document.getElementById('btnPdfCostFull');
    const btnCostExclude = document.getElementById('btnPdfCostExclude');

    const closeCostModal = () => {
      pendingPdfExport = null;
      if (modalCost) modalCost.setAttribute('hidden', '');
    };
    if (btnCostClose) btnCostClose.addEventListener('click', closeCostModal);
    if (modalCost) {
      modalCost.addEventListener('click', (e) => {
        if (e.target === modalCost) closeCostModal();
      });
    }
    if (btnCostFull) {
      btnCostFull.addEventListener('click', () => {
        const req = pendingPdfExport;
        closeCostModal();
        if (req) executeExport(req.kind, req.payload, true);
      });
    }
    if (btnCostExclude) {
      btnCostExclude.addEventListener('click', () => {
        const req = pendingPdfExport;
        closeCostModal();
        if (req) executeExport(req.kind, req.payload, false);
      });
    }
  }

  function syncModalConditionalFields() {
    const fitMode = document.getElementById('expGanttFitMode')?.value;
    const fitPagesWrap = document.getElementById('expFitPagesWrap');
    const fixedScaleWrap = document.getElementById('expFixedScaleWrap');
    if (fitPagesWrap) fitPagesWrap.style.display = fitMode === 'fit_n' ? '' : 'none';
    if (fixedScaleWrap) fixedScaleWrap.style.display = fitMode === 'fixed' ? '' : 'none';

    const rangeMode = document.getElementById('expDateRangeMode')?.value;
    const customRangeWrap = document.getElementById('expCustomRangeWrap');
    if (customRangeWrap) customRangeWrap.style.display = rangeMode === 'custom' ? 'grid' : 'none';
  }

  function openExportSettingsModal() {
    if (!ProjectStore.data) return;
    const cfg = ProjectStore.data.project.export_settings || {};
    const secs = cfg.sections || {};

    document.getElementById('expPaperSize').value = cfg.paper_size || 'A3';
    document.getElementById('expOrientation').value = cfg.orientation || 'landscape';

    document.querySelectorAll('[data-exp-section]').forEach((cb) => {
      const k = cb.dataset.expSection;
      cb.checked = secs[k] !== undefined ? !!secs[k] : (k !== 'notes_appendix');
    });

    const cols = new Set(cfg.gantt_columns || ['id', 'wbs', 'name', 'duration', 'start', 'finish', 'percent_complete']);
    document.querySelectorAll('[data-exp-gcol]').forEach((cb) => {
      cb.checked = cols.has(cb.dataset.expGcol);
    });

    document.getElementById('expGanttFitMode').value = cfg.gantt_fit_mode || 'fit_1';
    document.getElementById('expGanttFitPages').value = cfg.gantt_fit_pages || 2;
    document.getElementById('expGanttScale').value = cfg.gantt_scale || 'day';
    document.getElementById('expDateRangeMode').value = cfg.date_range_mode || 'all';
    document.getElementById('expDateStart').value = cfg.date_range_start || ProjectStore.schedule?.projectStartStr || '';
    document.getElementById('expDateEnd').value = cfg.date_range_end || ProjectStore.schedule?.projectFinishStr || '';
    document.getElementById('expExpandMode').value = cfg.expand_mode || 'all';
    document.getElementById('expLegendMode').value = cfg.legend_mode || 'every_page';

    document.getElementById('expHeaderLeft').value = cfg.header_left || '';
    document.getElementById('expHeaderCenter').value = cfg.header_center || '';
    document.getElementById('expHeaderRight').value = cfg.header_right || '';
    document.getElementById('expFooterLeft').value = cfg.footer_left || '';
    document.getElementById('expFooterCenter').value = cfg.footer_center || '';
    document.getElementById('expFooterRight').value = cfg.footer_right || '';

    syncModalConditionalFields();
    document.getElementById('modalExportSettings').removeAttribute('hidden');
  }

  function closeExportSettingsModal() {
    document.getElementById('modalExportSettings').setAttribute('hidden', '');
  }

  function applySettingsFromModal() {
    if (!ProjectStore.data) return;
    const prev = ProjectStore.data.project.export_settings || {};
    const sections = {};
    document.querySelectorAll('[data-exp-section]').forEach((cb) => {
      sections[cb.dataset.expSection] = cb.checked;
    });
    const ganttCols = [];
    document.querySelectorAll('[data-exp-gcol]').forEach((cb) => {
      if (cb.checked) ganttCols.push(cb.dataset.expGcol);
    });

    ProjectStore.data.project.export_settings = {
      ...prev,
      paper_size: document.getElementById('expPaperSize').value,
      orientation: document.getElementById('expOrientation').value,
      sections,
      gantt_columns: ganttCols.length > 0 ? ganttCols : ['id', 'name'],
      gantt_fit_mode: document.getElementById('expGanttFitMode').value,
      gantt_fit_pages: parseInt(document.getElementById('expGanttFitPages').value, 10) || 2,
      gantt_scale: document.getElementById('expGanttScale').value,
      date_range_mode: document.getElementById('expDateRangeMode').value,
      date_range_start: document.getElementById('expDateStart').value || '',
      date_range_end: document.getElementById('expDateEnd').value || '',
      expand_mode: document.getElementById('expExpandMode').value,
      legend_mode: document.getElementById('expLegendMode').value,
      header_left: document.getElementById('expHeaderLeft').value.trim(),
      header_center: document.getElementById('expHeaderCenter').value.trim(),
      header_right: document.getElementById('expHeaderRight').value.trim(),
      footer_left: document.getElementById('expFooterLeft').value.trim(),
      footer_center: document.getElementById('expFooterCenter').value.trim(),
      footer_right: document.getElementById('expFooterRight').value.trim(),
    };
    setDirty(true);
  }

  // Build full computed snapshot for backend Excel/PDF generator
  function buildExportPayload() {
    const data = ProjectStore.data;
    const sched = ProjectStore.schedule || ProjectScheduler.computeSchedule(data);
    const cost = ProjectStore.costSummary || (window.ProjectCost ? window.ProjectCost.computeCostSummary(data, sched) : {});

    const resMap = new Map();
    (data.resource_types || []).forEach((r) => resMap.set(r.id, r.name || ''));

    const computedTasks = (data.tasks || []).map((t) => {
      const r = sched.results.get(t.id) || {};
      return {
        id: t.id,
        rowNum: r.rowNum,
        wbs: r.wbs || '',
        level: r.level || 1,
        isSummary: !!r.isSummary,
        visible: r.visible !== false,
        collapsed: !!t.collapsed,
        is_milestone: !!t.is_milestone,
        milestone_color: t.milestone_color || '',
        name: t.name || '',
        duration: r.duration ?? t.duration ?? 1,
        startStr: r.startStr || '',
        plannedFinishStr: r.plannedFinishStr || '',
        effectiveFinishStr: r.effectiveFinishStr || '',
        actual_finish: t.actual_finish || '',
        percentComplete: r.percentComplete ?? t.percent_complete ?? 0,
        predecessorsStr: r.predecessorsStr || '',
        resourceTypeName: t.resource_type_id ? (resMap.get(t.resource_type_id) || '') : '',
        resource_name: t.resource_name || '',
        units: t.units ?? 1,
        totalFloat: r.totalFloat ?? 0,
        isCritical: !!r.isCritical,
        isOverdue: !!r.isOverdue,
        isDelayed: !!r.isDelayed,
        note: t.note || '',
      };
    });

    return {
      lang: window.PT.lang || 'zh_TW',
      project: data.project,
      calendar_exceptions: data.calendar_exceptions || [],
      resource_types: data.resource_types || [],
      nre_costs: data.nre_costs || [],
      tasks: computedTasks,
      task_links: data.task_links || [],
      summary: {
        projectStartStr: sched.projectStartStr,
        projectFinishStr: sched.projectFinishStr,
        totalDuration: sched.totalDuration,
        overallPercent: sched.overallPercent,
      },
      cost,
      export_settings: data.project.export_settings || {},
    };
  }

  async function triggerExport(kind) {
    if (!ProjectStore.data) return;

    // Q13: Ask whether to save before exporting if there are unsaved changes
    if (ProjectStore.isDirty) {
      if (confirm(window.PT.exp_unsaved_prompt)) {
        await saveProjectToServer();
        if (ProjectStore.isDirty) return; // Save failed
      }
    }

    const payload = buildExportPayload();

    // Ask whether to include cost information via custom modal ("完整" / "不含費用").
    // Using a custom modal also guarantees a fresh synchronous user click gesture
    // when opening the PDF preview tab, preventing Chrome popup blocking on first click.
    if (kind === 'pdf' || kind === 'pdf_preview' || kind === 'all') {
      const modalCost = document.getElementById('modalPdfCostChoice');
      if (modalCost) {
        pendingPdfExport = { kind, payload };
        modalCost.removeAttribute('hidden');
        const btnFull = document.getElementById('btnPdfCostFull');
        if (btnFull) btnFull.focus();
        return;
      }
      executeExport(kind, payload, true);
      return;
    }

    executeExport(kind, payload, true);
  }

  async function executeExport(kind, payload, includeCost) {
    if (kind === 'pdf' || kind === 'pdf_preview' || kind === 'all') {
      payload.include_cost = !!includeCost;
    }

    // For PDF preview: submit a real POST form directly to target="_blank" synchronously
    // inside the user click handler so Chrome opens the inline PDF tab without popup blocking.
    if (kind === 'pdf_preview') {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/projects/api/export/pdf?preview=1';
      form.target = '_blank';
      form.style.display = 'none';
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'payload';
      input.value = JSON.stringify(payload);
      form.appendChild(input);
      document.body.appendChild(form);
      form.submit();
      form.remove();
      return;
    }

    const endpointMap = {
      xlsx: '/projects/api/export/xlsx',
      pdf: '/projects/api/export/pdf',
      all: '/projects/api/export/all',
    };
    const url = endpointMap[kind];
    if (!url) return;

    showToast(window.PT.exp_generating, false);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        let errMsg = window.PT.exp_failed;
        try {
          const j = await res.json();
          if (j.error) errMsg = j.error;
        } catch (_) {}
        throw new Error(errMsg);
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);

      // Extract filename from Content-Disposition or build fallback
      let filename = `${payload.project.name || 'project'}.${kind === 'all' ? 'zip' : kind}`;
      const cd = res.headers.get('Content-Disposition') || '';
      const mStar = /filename\*=UTF-8''([^;\n]+)/i.exec(cd);
      const mPlain = /filename="?([^";\n]+)"?/i.exec(cd);
      if (mStar) {
        filename = decodeURIComponent(mStar[1]);
      } else if (mPlain) {
        filename = mPlain[1];
      }

      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      showToast(window.PT.exp_done, false);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  window.ProjectExport = {
    init: initExport,
  };
})();
