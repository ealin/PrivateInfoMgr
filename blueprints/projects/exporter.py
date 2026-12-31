"""Excel (.xlsx) and Paper-oriented PDF (.pdf) exporters for Personal Projects."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from io import BytesIO
import math
import os
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from reportlab.lib import colors
from reportlab.lib.pagesizes import A3, A4, LETTER, landscape, portrait
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as rl_canvas


def _register_pdf_fonts() -> tuple[str, str]:
    """Register a real TrueType CJK font (subset-embedded by ReportLab) so Traditional Chinese
    and English render accurately across macOS Preview, Chrome, and Acrobat."""
    regular_candidates = [
        # macOS native Traditional Chinese Heiti (STHeitiTC-Light)
        ('/System/Library/Fonts/STHeiti Light.ttc', 0),
        ('/System/Library/Fonts/Supplemental/Arial Unicode.ttf', None),
        # Windows Microsoft JhengHei (微軟正黑體)
        ('C:/Windows/Fonts/msjh.ttc', 0),
        ('C:/Windows/Fonts/mingliu.ttc', 0),
        # Linux Noto Sans CJK
        ('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 0),
    ]
    bold_candidates = [
        ('/System/Library/Fonts/STHeiti Medium.ttc', 0),
        ('C:/Windows/Fonts/msjhbd.ttc', 0),
        ('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 0),
    ]

    reg_name = None
    for path, sub_idx in regular_candidates:
        if os.path.exists(path):
            try:
                font = TTFont('ProjCJK', path, subfontIndex=sub_idx) if sub_idx is not None else TTFont('ProjCJK', path)
                pdfmetrics.registerFont(font)
                reg_name = 'ProjCJK'
                break
            except Exception:
                continue

    if not reg_name:
        try:
            pdfmetrics.getFont('MSung-Light')
        except KeyError:
            pdfmetrics.registerFont(UnicodeCIDFont('MSung-Light'))
        return 'MSung-Light', 'MSung-Light'

    bold_name = reg_name
    for path, sub_idx in bold_candidates:
        if os.path.exists(path):
            try:
                font = TTFont('ProjCJKBold', path, subfontIndex=sub_idx) if sub_idx is not None else TTFont('ProjCJKBold', path)
                pdfmetrics.registerFont(font)
                bold_name = 'ProjCJKBold'
                break
            except Exception:
                continue

    return reg_name, bold_name


_FONT_NAME, _FONT_BOLD = _register_pdf_fonts()


def _parse_iso(s: str) -> date | None:
    if not s:
        return None
    try:
        return datetime.strptime(s[:10], '%Y-%m-%d').date()
    except ValueError:
        return None


def _fmt_date(s: str, lang: str) -> str:
    if not s:
        return ''
    return s.replace('-', '/') if lang == 'zh_TW' else s


def _fmt_num(v: Any) -> str:
    try:
        f = round(float(v or 0), 2)
        if f == int(f):
            return f'{int(f):,}'
        return f'{f:,.2f}'
    except (TypeError, ValueError):
        return '0'


def _labels(lang: str) -> dict[str, str]:
    if lang == 'en':
        return {
            'sheet_info': 'Project Info',
            'sheet_wbs': 'WBS Plan',
            'sheet_gantt': 'Gantt Chart',
            'sheet_ms': 'Milestones',
            'sheet_cost_l1': 'Cost by L1',
            'sheet_cost_role': 'Cost by Role',
            'sheet_rates': 'Resource Rates',
            'sheet_nre': 'Other NRE Costs',
            'nre_label': 'Other NRE Costs',
            'nre_cat': 'Cost Category',
            'nre_amt': 'Amount',
            'project_name': 'Project Name',
            'start_date': 'Start Date',
            'finish_date': 'Est. Finish Date',
            'duration': 'Total Duration (Workdays)',
            'progress': 'Overall Progress',
            'total_cost': 'Total Project Cost',
            'currency': 'Currency',
            'dpm': 'Workdays / Person-Month',
            'workdays': 'Weekly Workdays',
            'exceptions': 'Calendar Exceptions',
            'exc_range': 'Date Range',
            'exc_type': 'Type',
            'exc_note': 'Note',
            'holiday': 'Holiday',
            'workday': 'Workday',
            'col_id': 'ID',
            'col_wbs': 'WBS',
            'col_name': 'Task Name',
            'col_dur': 'Days',
            'col_start': 'Start',
            'col_finish': 'Est. Finish',
            'col_actual': 'Actual Finish',
            'col_pct': '% Done',
            'col_pred': 'Predecessors',
            'col_role': 'Role',
            'col_assignee': 'Assignee',
            'col_units': 'Units',
            'col_ms': 'MS',
            'col_float': 'Float',
            'col_note': 'Note',
            'col_status': 'Status',
            'col_l1': 'Level-1 Task',
            'col_effort': 'Effort',
            'col_unit': 'Unit',
            'col_rate': 'Rate',
            'col_cost': 'Cost',
            'col_share': 'Share',
            'unit_month': 'Person-Month',
            'unit_day': 'Person-Day',
            'subtotal': 'Subtotal',
            'grand_total': 'Project Total',
            'status_done': 'Completed',
            'status_upcoming': 'Upcoming',
            'status_delayed': 'Delayed',
            'status_overdue': 'Overdue',
            'sec_cover': 'Project Overview',
            'sec_wbs': 'WBS Work Plan',
            'sec_gantt': 'Gantt Chart',
            'sec_ms': 'Milestone Report',
            'sec_ms_chart': 'Project Milestone Timeline',
            'ms_period': 'Project Period',
            'ms_workdays': 'Total Workdays',
            'ms_caldays': 'Total Calendar Days',
            'unit_workdays': 'workdays',
            'unit_caldays': 'days',
            'sec_crit': 'Critical Path Report',
            'sec_cost_l1': 'Cost Summary (By Level-1 WBS)',
            'sec_cost_role': 'Cost Summary (By Resource Type)',
            'sec_notes': 'Task Notes Appendix',
            'page_of': 'Page {n} / {m}',
            'printed_on': 'Printed',
            'legend': 'Legend',
            'leg_normal': 'Normal Task',
            'leg_crit': 'Critical Path',
            'leg_summary': 'Summary Task',
            'leg_ms': 'Milestone',
            'leg_prog': 'Progress',
            'weekdays': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
            'task_stats': 'Tasks / Milestones / Critical',
            'no_data': 'No data',
        }
    return {
        'sheet_info': '專案資訊',
        'sheet_wbs': 'WBS工作計畫',
        'sheet_gantt': '甘特圖',
        'sheet_ms': '里程碑',
        'sheet_cost_l1': '費用-依第一層工作',
        'sheet_cost_role': '費用-依職能',
        'sheet_rates': '資源費率',
        'sheet_nre': '其他NRE費用',
        'nre_label': '其他 NRE 費用',
        'nre_cat': '費用種類',
        'nre_amt': '金額',
        'project_name': '專案名稱',
        'start_date': '啟動日期',
        'finish_date': '預計完成日期',
        'duration': '總工期（工作天）',
        'progress': '整體完成率',
        'total_cost': '專案總費用',
        'currency': '幣別',
        'dpm': '1 人月換算工作天數',
        'workdays': '每週工作日',
        'exceptions': '例外日設定（假日／補班）',
        'exc_range': '日期區間',
        'exc_type': '類型',
        'exc_note': '說明',
        'holiday': '休假',
        'workday': '補班',
        'col_id': 'ID',
        'col_wbs': 'WBS',
        'col_name': '工作名稱',
        'col_dur': '工期(天)',
        'col_start': '起始日',
        'col_finish': '預計結束',
        'col_actual': '實際結束',
        'col_pct': '完成%',
        'col_pred': '前置工作',
        'col_role': '職能',
        'col_assignee': '人員',
        'col_units': '人數',
        'col_ms': '里程碑',
        'col_float': '寬裕',
        'col_note': '備註',
        'col_status': '狀態',
        'col_l1': '第一層工作',
        'col_effort': '工時',
        'col_unit': '單位',
        'col_rate': '單價',
        'col_cost': '費用',
        'col_share': '占比',
        'unit_month': '人月',
        'unit_day': '人天',
        'subtotal': '小計',
        'grand_total': '專案總計',
        'status_done': '已完成',
        'status_upcoming': '未完成',
        'status_delayed': '延遲完成',
        'status_overdue': '已逾期',
        'sec_cover': '專案總覽',
        'sec_wbs': 'WBS 工作計畫表',
        'sec_gantt': '專案甘特圖',
        'sec_ms': '里程碑報表',
        'sec_ms_chart': '專案里程碑時間軸',
        'ms_period': '專案起迄時間',
        'ms_workdays': '總工作天數',
        'ms_caldays': '總日曆天數',
        'unit_workdays': '工作天',
        'unit_caldays': '日曆天',
        'sec_crit': '要徑工作報表',
        'sec_cost_l1': '費用評估表（依第一層工作）',
        'sec_cost_role': '費用評估表（依職能彙總）',
        'sec_notes': '工作備註附錄',
        'page_of': '第 {n} 頁 / 共 {m} 頁',
        'printed_on': '列印日期',
        'legend': '圖例',
        'leg_normal': '一般工作',
        'leg_crit': '要徑工作',
        'leg_summary': '摘要工作',
        'leg_ms': '里程碑',
        'leg_prog': '完成進度',
        'weekdays': ['週一', '週二', '週三', '週四', '週五', '週六', '週日'],
        'task_stats': '工作數／里程碑數／要徑數',
        'no_data': '無資料',
    }


def _format_workdays(bits: str, names: list[str]) -> str:
    b = (bits or '1111100').ljust(7, '0')
    return '、'.join(names[i] for i in range(7) if b[i] == '1')


def _ms_status_label(t: dict, L: dict[str, str]) -> str:
    if t.get('isDelayed'):
        return L['status_delayed']
    if float(t.get('percentComplete', 0) or 0) >= 100:
        return L['status_done']
    if t.get('isOverdue'):
        return L['status_overdue']
    return L['status_upcoming']


# ═══════════════════════════════════════════════════════════════════════════
# 1. EXCEL EXPORTER (.xlsx)
# ═══════════════════════════════════════════════════════════════════════════

def build_excel_bytes(payload: dict[str, Any]) -> bytes:
    lang = payload.get('lang', 'zh_TW')
    L = _labels(lang)
    proj = payload.get('project') or {}
    excs = payload.get('calendar_exceptions') or []
    res_types = payload.get('resource_types') or []
    tasks = payload.get('tasks') or []
    summary = payload.get('summary') or {}
    cost = payload.get('cost') or {}
    currency = proj.get('currency', 'USD')

    wb = Workbook()

    # Common styles
    thin_side = Side(style='thin', color='D0D5DD')
    border_thin = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)
    fill_hdr = PatternFill('solid', fgColor='243B6B')
    font_hdr = Font(name='Arial', size=10, bold=True, color='FFFFFF')
    fill_summary = PatternFill('solid', fgColor='EEF2F9')
    fill_crit = PatternFill('solid', fgColor='FDECEC')
    fill_total = PatternFill('solid', fgColor='D9E3F5')
    fill_sub = PatternFill('solid', fgColor='F4F6FA')

    # ── Sheet 1: Project Info ──
    ws_info = wb.active
    ws_info.title = L['sheet_info']
    ws_info.column_dimensions['A'].width = 28
    ws_info.column_dimensions['B'].width = 36
    ws_info.column_dimensions['C'].width = 16
    ws_info.column_dimensions['D'].width = 28

    ws_info['A1'] = proj.get('name', '')
    ws_info['A1'].font = Font(name='Arial', size=16, bold=True, color='1D2939')
    ws_info.merge_cells('A1:D1')

    info_rows = [
        (L['project_name'], proj.get('name', '')),
        (L['start_date'], _fmt_date(summary.get('projectStartStr') or proj.get('start_date', ''), lang)),
        (L['finish_date'], _fmt_date(summary.get('projectFinishStr', ''), lang)),
        (L['duration'], summary.get('totalDuration', 0)),
        (L['progress'], f"{summary.get('overallPercent', 0)}%"),
        (L['total_cost'], f"{currency} {_fmt_num(cost.get('totalCost', 0))}"),
        (L['currency'], currency),
        (L['dpm'], proj.get('days_per_month', 22)),
        (L['workdays'], _format_workdays(proj.get('work_weekdays', '1111100'), L['weekdays'])),
    ]
    row_i = 3
    for k, v in info_rows:
        c1 = ws_info.cell(row=row_i, column=1, value=k)
        c2 = ws_info.cell(row=row_i, column=2, value=v)
        c1.font = Font(name='Arial', size=10, bold=True)
        c1.fill = fill_sub
        c1.border = border_thin
        c2.font = Font(name='Arial', size=10)
        c2.border = border_thin
        row_i += 1

    row_i += 1
    ws_info.cell(row=row_i, column=1, value=L['exceptions']).font = Font(name='Arial', size=12, bold=True)
    row_i += 1
    for ci, h in enumerate([L['exc_range'], L['exc_type'], L['exc_note']], start=1):
        cell = ws_info.cell(row=row_i, column=ci, value=h)
        cell.font = font_hdr
        cell.fill = fill_hdr
        cell.border = border_thin
    row_i += 1
    for exc in excs:
        s_d = _fmt_date(exc.get('start_date', ''), lang)
        e_d = _fmt_date(exc.get('end_date', ''), lang)
        rng = s_d if s_d == e_d or not e_d else f'{s_d} ~ {e_d}'
        etype = L['holiday'] if exc.get('type') == 'holiday' else L['workday']
        for ci, val in enumerate([rng, etype, exc.get('note', '')], start=1):
            cell = ws_info.cell(row=row_i, column=ci, value=val)
            cell.border = border_thin
        row_i += 1

    # ── Sheet 2: WBS Plan (with Excel native outline grouping) ──
    ws_wbs = wb.create_sheet(L['sheet_wbs'])
    ws_wbs.sheet_properties.outlinePr.summaryBelow = False
    wbs_headers = [
        L['col_id'], L['col_wbs'], L['col_name'], L['col_dur'], L['col_start'],
        L['col_finish'], L['col_actual'], L['col_pct'], L['col_pred'],
        L['col_role'], L['col_assignee'], L['col_units'], L['col_ms'], L['col_float'], L['col_note'],
    ]
    wbs_widths = [6, 10, 38, 10, 13, 13, 13, 9, 14, 16, 14, 8, 8, 8, 30]
    for ci, (h, w) in enumerate(zip(wbs_headers, wbs_widths), start=1):
        cell = ws_wbs.cell(row=1, column=ci, value=h)
        cell.font = font_hdr
        cell.fill = fill_hdr
        cell.alignment = Alignment(horizontal='center', vertical='center')
        cell.border = border_thin
        ws_wbs.column_dimensions[get_column_letter(ci)].width = w
    ws_wbs.freeze_panes = 'D2'

    for r_idx, t in enumerate(tasks, start=2):
        lvl = int(t.get('level', 1) or 1)
        is_sum = bool(t.get('isSummary'))
        is_ms = bool(t.get('is_milestone')) and not is_sum
        is_crit = bool(t.get('isCritical')) and not is_sum
        indent = '  ' * max(0, lvl - 1)
        prefix = '◆ ' if is_ms else ''
        overdue = ' ⚠' if t.get('isOverdue') else ''
        display_name = f"{indent}{prefix}{t.get('name', '')}{overdue}"

        vals = [
            t.get('rowNum', r_idx - 1),
            t.get('wbs', ''),
            display_name,
            t.get('duration', 1),
            _fmt_date(t.get('startStr', ''), lang),
            _fmt_date(t.get('plannedFinishStr', ''), lang),
            _fmt_date(t.get('actual_finish', ''), lang),
            f"{round(float(t.get('percentComplete', 0) or 0))}%",
            t.get('predecessorsStr', ''),
            '' if (is_sum or is_ms) else t.get('resourceTypeName', ''),
            '' if is_sum else t.get('resource_name', ''),
            '' if (is_sum or is_ms) else t.get('units', 1),
            '◆' if is_ms else '',
            t.get('totalFloat', 0),
            t.get('note', ''),
        ]
        font_sz = 13 if lvl == 1 else (11 if lvl == 2 else (10 if lvl == 3 else 9.5))
        font_color = 'C62828' if is_crit else '1D2939'
        row_font = Font(name='Arial', size=font_sz, bold=(lvl <= 2 or is_sum), color=font_color)

        for ci, v in enumerate(vals, start=1):
            cell = ws_wbs.cell(row=r_idx, column=ci, value=v)
            cell.font = row_font
            cell.border = border_thin
            if is_sum:
                cell.fill = fill_summary
            elif is_crit:
                cell.fill = fill_crit
            if ci in (1, 4, 8, 12, 13, 14):
                cell.alignment = Alignment(horizontal='center', vertical='center')
            else:
                cell.alignment = Alignment(vertical='center')

        if lvl > 1:
            ws_wbs.row_dimensions[r_idx].outlineLevel = min(lvl - 1, 7)

    # ── Sheet 3: Gantt Chart (Q16 auto day vs week) ──
    ws_gantt = wb.create_sheet(L['sheet_gantt'])
    p_start = _parse_iso(summary.get('projectStartStr') or proj.get('start_date', '')) or date.today()
    p_end = _parse_iso(summary.get('projectFinishStr') or '') or p_start
    span_days = max(1, (p_end - p_start).days + 1)
    use_weeks = span_days > 180

    # Build time buckets
    buckets: list[tuple[date, date, str]] = []
    if use_weeks:
        cur = p_start - timedelta(days=p_start.weekday())
        while cur <= p_end + timedelta(days=6):
            buckets.append((cur, cur + timedelta(days=6), cur.strftime('%m/%d')))
            cur += timedelta(days=7)
    else:
        cur = p_start
        while cur <= p_end:
            buckets.append((cur, cur, cur.strftime('%m/%d')))
            cur += timedelta(days=1)

    for ci, (h, w) in enumerate([(L['col_id'], 6), (L['col_wbs'], 9), (L['col_name'], 30)], start=1):
        c = ws_gantt.cell(row=1, column=ci, value=h)
        c.font = font_hdr
        c.fill = fill_hdr
        c.border = border_thin
        ws_gantt.column_dimensions[get_column_letter(ci)].width = w

    for bi, (bs, be, lbl) in enumerate(buckets, start=4):
        c = ws_gantt.cell(row=1, column=bi, value=lbl)
        c.font = Font(name='Arial', size=8, bold=True, color='FFFFFF')
        c.fill = fill_hdr
        c.alignment = Alignment(horizontal='center', vertical='center')
        c.border = border_thin
        ws_gantt.column_dimensions[get_column_letter(bi)].width = 5.5 if use_weeks else 4.2

    ws_gantt.freeze_panes = 'D2'

    fill_bar_norm = PatternFill('solid', fgColor='5B8AF5')
    fill_bar_crit = PatternFill('solid', fgColor='E05555')
    fill_bar_sum = PatternFill('solid', fgColor='3B4A6B')
    fill_bar_ms = PatternFill('solid', fgColor='F5B95B')
    fill_wknd = PatternFill('solid', fgColor='F2F4F7')

    for r_idx, t in enumerate(tasks, start=2):
        lvl = int(t.get('level', 1) or 1)
        is_sum = bool(t.get('isSummary'))
        is_ms = bool(t.get('is_milestone')) and not is_sum
        is_crit = bool(t.get('isCritical'))
        ts = _parse_iso(t.get('startStr', ''))
        te = _parse_iso(t.get('effectiveFinishStr') or t.get('plannedFinishStr', ''))

        c1 = ws_gantt.cell(row=r_idx, column=1, value=t.get('rowNum', r_idx - 1))
        c2 = ws_gantt.cell(row=r_idx, column=2, value=t.get('wbs', ''))
        c3 = ws_gantt.cell(row=r_idx, column=3, value=('  ' * max(0, lvl - 1)) + t.get('name', ''))
        for c in (c1, c2, c3):
            c.font = Font(name='Arial', size=9.5, bold=is_sum)
            c.border = border_thin

        for bi, (bs, be, _) in enumerate(buckets, start=4):
            cell = ws_gantt.cell(row=r_idx, column=bi)
            cell.border = border_thin
            if ts and te and not (be < ts or bs > te):
                if is_ms:
                    cell.value = '◆'
                    cell.alignment = Alignment(horizontal='center', vertical='center')
                    cell.font = Font(name='Arial', size=10, bold=True, color='FFFFFF')
                    cell.fill = fill_bar_crit if is_crit else fill_bar_ms
                elif is_sum:
                    cell.fill = fill_bar_sum
                elif is_crit:
                    cell.fill = fill_bar_crit
                else:
                    cell.fill = fill_bar_norm
            elif not use_weeks and bs.weekday() >= 5:
                cell.fill = fill_wknd

    # ── Sheet 4: Milestones ──
    ws_ms = wb.create_sheet(L['sheet_ms'])
    ms_headers = [L['col_wbs'], L['col_name'], L['col_finish'], L['col_actual'], L['col_status']]
    for ci, (h, w) in enumerate(zip(ms_headers, [10, 36, 14, 14, 14]), start=1):
        c = ws_ms.cell(row=1, column=ci, value=h)
        c.font = font_hdr
        c.fill = fill_hdr
        c.border = border_thin
        ws_ms.column_dimensions[get_column_letter(ci)].width = w

    ms_rows = [t for t in tasks if t.get('is_milestone') and not t.get('isSummary')]
    ms_rows.sort(key=lambda x: (x.get('effectiveFinishStr') or x.get('plannedFinishStr') or '', x.get('rowNum', 0)))
    for r_idx, t in enumerate(ms_rows, start=2):
        vals = [
            t.get('wbs', ''),
            f"◆ {t.get('name', '')}",
            _fmt_date(t.get('plannedFinishStr', ''), lang),
            _fmt_date(t.get('actual_finish', ''), lang),
            _ms_status_label(t, L),
        ]
        for ci, v in enumerate(vals, start=1):
            c = ws_ms.cell(row=r_idx, column=ci, value=v)
            c.border = border_thin

    # ── Sheet 5: Cost by Level 1 ──
    ws_c1 = wb.create_sheet(L['sheet_cost_l1'])
    c1_headers = [L['col_l1'], L['col_role'], L['col_effort'], L['col_unit'], L['col_rate'], L['col_cost']]
    for ci, (h, w) in enumerate(zip(c1_headers, [28, 22, 12, 12, 15, 18]), start=1):
        c = ws_c1.cell(row=1, column=ci, value=h)
        c.font = font_hdr
        c.fill = fill_hdr
        c.border = border_thin
        ws_c1.column_dimensions[get_column_letter(ci)].width = w

    r_idx = 2
    for grp in cost.get('byL1') or []:
        items = grp.get('items') or []
        if not items:
            continue
        for i, it in enumerate(items):
            unit_lbl = L['unit_month'] if it.get('unit') == 'month' else L['unit_day']
            vals = [
                f"{grp.get('wbs', '')} {grp.get('name', '')}" if i == 0 else '',
                it.get('name', ''),
                round(float(it.get('effort', 0) or 0), 2),
                unit_lbl,
                round(float(it.get('rate', 0) or 0), 2),
                round(float(it.get('cost', 0) or 0), 2),
            ]
            for ci, v in enumerate(vals, start=1):
                c = ws_c1.cell(row=r_idx, column=ci, value=v)
                c.border = border_thin
            r_idx += 1
        # Subtotal row
        for ci in range(1, 7):
            c = ws_c1.cell(row=r_idx, column=ci)
            c.fill = fill_sub
            c.border = border_thin
        ws_c1.cell(row=r_idx, column=5, value=L['subtotal']).font = Font(name='Arial', size=10, bold=True)
        sc = ws_c1.cell(row=r_idx, column=6, value=round(float(grp.get('subtotalCost', 0) or 0), 2))
        sc.font = Font(name='Arial', size=10, bold=True)
        r_idx += 1

    nre_items = payload.get('nre_costs') or cost.get('nreItems') or []
    include_nre = bool(cost.get('includeNre', False))
    nre_total = float(cost.get('nreTotal', 0) or 0)

    if include_nre and nre_items:
        for i, nc in enumerate(nre_items):
            vals = [
                L['nre_label'] if i == 0 else '',
                nc.get('category', ''),
                '—',
                '—',
                nc.get('note', ''),
                round(float(nc.get('amount', 0) or 0), 2),
            ]
            for ci, v in enumerate(vals, start=1):
                c = ws_c1.cell(row=r_idx, column=ci, value=v)
                c.border = border_thin
            r_idx += 1
        for ci in range(1, 7):
            c = ws_c1.cell(row=r_idx, column=ci)
            c.fill = fill_sub
            c.border = border_thin
        ws_c1.cell(row=r_idx, column=5, value=L['subtotal']).font = Font(name='Arial', size=10, bold=True)
        ws_c1.cell(row=r_idx, column=6, value=round(nre_total, 2)).font = Font(name='Arial', size=10, bold=True)
        r_idx += 1

    for ci in range(1, 7):
        c = ws_c1.cell(row=r_idx, column=ci)
        c.fill = fill_total
        c.border = border_thin
    ws_c1.cell(row=r_idx, column=5, value=L['grand_total']).font = Font(name='Arial', size=11, bold=True)
    ws_c1.cell(row=r_idx, column=6, value=round(float(cost.get('totalCost', 0) or 0), 2)).font = Font(name='Arial', size=11, bold=True)

    # ── Sheet 6: Cost by Resource Type ──
    ws_c2 = wb.create_sheet(L['sheet_cost_role'])
    c2_headers = [L['col_role'], L['col_effort'], L['col_unit'], L['col_rate'], L['col_cost'], L['col_share']]
    for ci, (h, w) in enumerate(zip(c2_headers, [24, 14, 12, 15, 18, 12]), start=1):
        c = ws_c2.cell(row=1, column=ci, value=h)
        c.font = font_hdr
        c.fill = fill_hdr
        c.border = border_thin
        ws_c2.column_dimensions[get_column_letter(ci)].width = w

    r_idx = 2
    for it in cost.get('byResource') or []:
        unit_lbl = L['unit_month'] if it.get('unit') == 'month' else L['unit_day']
        vals = [
            it.get('name', ''),
            round(float(it.get('effort', 0) or 0), 2),
            unit_lbl,
            round(float(it.get('rate', 0) or 0), 2),
            round(float(it.get('cost', 0) or 0), 2),
            f"{round(float(it.get('sharePct', 0) or 0), 1)}%",
        ]
        for ci, v in enumerate(vals, start=1):
            c = ws_c2.cell(row=r_idx, column=ci, value=v)
            c.border = border_thin
        r_idx += 1

    if include_nre and nre_total > 0:
        tot_c = float(cost.get('totalCost', 0) or 0)
        nre_pct = (nre_total / tot_c * 100.0) if tot_c > 0 else 0.0
        vals = [L['nre_label'], '—', '—', '—', round(nre_total, 2), f'{round(nre_pct, 1)}%']
        for ci, v in enumerate(vals, start=1):
            c = ws_c2.cell(row=r_idx, column=ci, value=v)
            c.border = border_thin
        r_idx += 1

    for ci in range(1, 7):
        c = ws_c2.cell(row=r_idx, column=ci)
        c.fill = fill_total
        c.border = border_thin
    ws_c2.cell(row=r_idx, column=4, value=L['grand_total']).font = Font(name='Arial', size=11, bold=True)
    ws_c2.cell(row=r_idx, column=5, value=round(float(cost.get('totalCost', 0) or 0), 2)).font = Font(name='Arial', size=11, bold=True)
    ws_c2.cell(row=r_idx, column=6, value='100%' if float(cost.get('totalCost', 0) or 0) > 0 else '0%').font = Font(name='Arial', size=11, bold=True)

    # ── Sheet 7: Resource Rates ──
    ws_rt = wb.create_sheet(L['sheet_rates'])
    rt_headers = [L['col_role'], L['col_unit'], f"{L['col_rate']} ({currency})", L['col_note']]
    for ci, (h, w) in enumerate(zip(rt_headers, [24, 14, 18, 36]), start=1):
        c = ws_rt.cell(row=1, column=ci, value=h)
        c.font = font_hdr
        c.fill = fill_hdr
        c.border = border_thin
        ws_rt.column_dimensions[get_column_letter(ci)].width = w

    for r_idx, rt in enumerate(res_types, start=2):
        unit_lbl = L['unit_month'] if rt.get('unit') == 'month' else L['unit_day']
        for ci, v in enumerate([rt.get('name', ''), unit_lbl, rt.get('rate', 0), rt.get('note', '')], start=1):
            c = ws_rt.cell(row=r_idx, column=ci, value=v)
            c.border = border_thin

    # ── Sheet 8: Other NRE Costs (if any) ──
    if nre_items:
        ws_nre = wb.create_sheet(L['sheet_nre'])
        nre_headers = [L['nre_cat'], f"{L['nre_amt']} ({currency})", L['col_note']]
        for ci, (h, w) in enumerate(zip(nre_headers, [26, 18, 42]), start=1):
            c = ws_nre.cell(row=1, column=ci, value=h)
            c.font = font_hdr
            c.fill = fill_hdr
            c.border = border_thin
            ws_nre.column_dimensions[get_column_letter(ci)].width = w
        for r_idx, nc in enumerate(nre_items, start=2):
            for ci, v in enumerate([nc.get('category', ''), round(float(nc.get('amount', 0) or 0), 2), nc.get('note', '')], start=1):
                c = ws_nre.cell(row=r_idx, column=ci, value=v)
                c.border = border_thin
        tot_row = len(nre_items) + 2
        for ci in range(1, 4):
            c = ws_nre.cell(row=tot_row, column=ci)
            c.fill = fill_total
            c.border = border_thin
        ws_nre.cell(row=tot_row, column=1, value=L['subtotal']).font = Font(name='Arial', size=10, bold=True)
        ws_nre.cell(row=tot_row, column=2, value=round(nre_total, 2)).font = Font(name='Arial', size=10, bold=True)

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ═══════════════════════════════════════════════════════════════════════════
# 2. PAPER-ORIENTED PDF EXPORTER (.pdf) via ReportLab
# ═══════════════════════════════════════════════════════════════════════════

class _NumberedCanvas(rl_canvas.Canvas):
    """Two-pass ReportLab canvas to stamp exact 'Page N / M' on every page."""

    def __init__(self, *args, page_meta_list=None, lang='zh_TW', **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []
        self._page_meta_list = page_meta_list if page_meta_list is not None else []
        self._lang = lang

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        if len(self._saved_page_states) < len(self._page_meta_list):
            self._saved_page_states.append(dict(self.__dict__))
        total = len(self._saved_page_states)
        L = _labels(self._lang)
        for idx, state in enumerate(self._saved_page_states):
            self.__dict__.update(state)
            meta = self._page_meta_list[idx] if idx < len(self._page_meta_list) else {}
            self._draw_chrome(idx + 1, total, meta, L)
            super().showPage()
        super().save()

    def _draw_chrome(self, page_num: int, total_pages: int, meta: dict, L: dict):
        w, h = self._pagesize
        m = 36
        self.saveState()
        # Header
        self.setStrokeColor(colors.HexColor('#CBD5E1'))
        self.setLineWidth(0.6)
        self.line(m, h - 32, w - m, h - 32)
        self.setFont(_FONT_NAME, 8.5)
        self.setFillColor(colors.HexColor('#475569'))
        self.drawString(m, h - 25, meta.get('h_left', ''))
        self.drawCentredString(w / 2, h - 25, meta.get('h_center', ''))
        self.drawRightString(w - m, h - 25, meta.get('h_right', ''))

        # Footer
        self.line(m, 30, w - m, 30)
        self.drawString(m, 18, meta.get('f_left', ''))
        page_str = L['page_of'].format(n=page_num, m=total_pages)
        self.drawCentredString(w / 2, 18, meta.get('f_center') or page_str)
        self.drawRightString(w - m, 18, meta.get('f_right', ''))
        self.restoreState()


def _truncate_text(c, text: str, max_w: float, font_size: float) -> str:
    s = str(text or '')
    if not s:
        return ''
    if c.stringWidth(s, _FONT_NAME, font_size) <= max_w:
        return s
    ell = '…'
    lo, hi = 0, len(s)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if c.stringWidth(s[:mid] + ell, _FONT_NAME, font_size) <= max_w:
            lo = mid
        else:
            hi = mid - 1
    return s[:lo] + ell


def build_pdf_bytes(payload: dict[str, Any]) -> bytes:
    lang = payload.get('lang', 'zh_TW')
    L = _labels(lang)
    proj = payload.get('project') or {}
    excs = payload.get('calendar_exceptions') or []
    all_tasks = payload.get('tasks') or []
    links = payload.get('task_links') or []
    summary = payload.get('summary') or {}
    cost = payload.get('cost') or {}
    cfg = payload.get('export_settings') or {}
    sections = cfg.get('sections') or {}
    currency = proj.get('currency', 'USD')

    # Paper size & orientation
    size_map = {'A3': A3, 'A4': A4, 'LETTER': LETTER}
    base_size = size_map.get(str(cfg.get('paper_size', 'A3')).upper(), A3)
    orient = str(cfg.get('orientation', 'landscape')).lower()
    pagesize = portrait(base_size) if orient == 'portrait' else landscape(base_size)
    page_w, page_h = pagesize

    margin = 36
    top_y = page_h - 46
    bot_y = 42
    usable_w = page_w - margin * 2

    # Expand mode, WBS phase & cost visibility
    expand_mode = cfg.get('expand_mode', 'all')
    is_tracking = str(cfg.get('wbs_phase', 'design')).lower() == 'tracking'
    include_cost = bool(payload.get('include_cost', True))
    tasks = [t for t in all_tasks if t.get('visible', True)] if expand_mode == 'current' else list(all_tasks)

    today_str = datetime.now().strftime('%Y-%m-%d')
    proj_range = f"{_fmt_date(summary.get('projectStartStr') or proj.get('start_date', ''), lang)} ~ {_fmt_date(summary.get('projectFinishStr', ''), lang)}"

    page_meta_list: list[dict] = []
    buf = BytesIO()
    c = _NumberedCanvas(buf, pagesize=pagesize, page_meta_list=page_meta_list, lang=lang)
    first_page = True

    def start_page(chapter_title: str, f_right_extra: str = '') -> float:
        nonlocal first_page
        if not first_page:
            c.showPage()
        first_page = False
        h_left = cfg.get('header_left') or proj.get('name', '')
        h_center = cfg.get('header_center') or chapter_title
        h_right = cfg.get('header_right') or f"{L['printed_on']}: {_fmt_date(today_str, lang)}"
        f_left = cfg.get('footer_left') or proj_range
        f_center = cfg.get('footer_center') or ''
        f_right = cfg.get('footer_right') or f_right_extra
        page_meta_list.append({
            'h_left': h_left, 'h_center': h_center, 'h_right': h_right,
            'f_left': f_left, 'f_center': f_center, 'f_right': f_right,
        })
        return top_y

    def draw_section_heading(y: float, title: str) -> float:
        c.setFont(_FONT_BOLD, 14)
        c.setFillColor(colors.HexColor('#1E293B'))
        c.drawString(margin, y - 14, title)
        c.setStrokeColor(colors.HexColor('#243B6B'))
        c.setLineWidth(1.2)
        c.line(margin, y - 20, page_w - margin, y - 20)
        return y - 32

    def draw_simple_table(
        chapter_title: str,
        title: str,
        headers: list[str],
        col_widths: list[float],
        rows: list[dict],
        row_h: float = 18,
    ) -> None:
        y = start_page(chapter_title)
        y = draw_section_heading(y, title)

        def draw_header(cur_y: float) -> float:
            c.setFillColor(colors.HexColor('#243B6B'))
            c.rect(margin, cur_y - row_h, sum(col_widths), row_h, fill=1, stroke=0)
            c.setFillColor(colors.white)
            c.setFont(_FONT_BOLD, 8.5)
            x = margin
            for h_txt, cw in zip(headers, col_widths):
                c.drawString(x + 4, cur_y - row_h + 5, _truncate_text(c, h_txt, cw - 8, 8.5))
                x += cw
            return cur_y - row_h

        y = draw_header(y)

        if not rows:
            c.setFont(_FONT_NAME, 9.5)
            c.setFillColor(colors.HexColor('#64748B'))
            c.drawString(margin + 6, y - 18, L['no_data'])
            return

        for i, r in enumerate(rows):
            # Orphan prevention: don't place a summary row at the very bottom alone
            needed = row_h * 2 if r.get('is_summary') else row_h
            if y - needed < bot_y:
                y = start_page(chapter_title)
                y = draw_header(y)

            bg = r.get('bg')
            if bg:
                c.setFillColor(colors.HexColor(bg))
                c.rect(margin, y - row_h, sum(col_widths), row_h, fill=1, stroke=0)

            c.setStrokeColor(colors.HexColor('#E2E8F0'))
            c.setLineWidth(0.4)
            c.line(margin, y - row_h, margin + sum(col_widths), y - row_h)

            fg = r.get('fg', '#1E293B')
            fs = r.get('font_size', 8.5)
            font_to_use = _FONT_BOLD if r.get('is_summary') or r.get('bold') else _FONT_NAME
            c.setFillColor(colors.HexColor(fg))
            c.setFont(font_to_use, fs)

            x = margin
            aligns = r.get('aligns') or []
            for ci, (val, cw) in enumerate(zip(r['cells'], col_widths)):
                txt = _truncate_text(c, val, cw - 8, fs)
                al = aligns[ci] if ci < len(aligns) else 'L'
                if al == 'R':
                    c.drawRightString(x + cw - 4, y - row_h + 5, txt)
                elif al == 'C':
                    c.drawCentredString(x + cw / 2, y - row_h + 5, txt)
                else:
                    c.drawString(x + 4, y - row_h + 5, txt)
                x += cw
            y -= row_h

    # ── Chapter 1: Cover / Project Overview ──
    if sections.get('cover', True):
        y = start_page(L['sec_cover'])
        c.setFont(_FONT_BOLD, 22)
        c.setFillColor(colors.HexColor('#1E293B'))
        c.drawString(margin, y - 26, proj.get('name', ''))
        c.setStrokeColor(colors.HexColor('#243B6B'))
        c.setLineWidth(2)
        c.line(margin, y - 36, page_w - margin, y - 36)
        y -= 56

        ms_cnt = sum(1 for t in all_tasks if t.get('is_milestone') and not t.get('isSummary'))
        crit_cnt = sum(1 for t in all_tasks if t.get('isCritical') and not t.get('isSummary'))
        leaf_cnt = sum(1 for t in all_tasks if not t.get('isSummary'))

        cov_start = _parse_iso(summary.get('projectStartStr') or proj.get('start_date', ''))
        cov_end = _parse_iso(summary.get('projectFinishStr', ''))
        cov_workdays = int(summary.get('totalDuration', 0) or 0)
        cov_caldays = max(1, (cov_end - cov_start).days + 1) if (cov_start and cov_end and cov_end >= cov_start) else 0
        dur_display = f"{cov_workdays} {L['unit_workdays']} / {cov_caldays} {L['unit_caldays']}"

        kpis = [
            (L['start_date'], _fmt_date(summary.get('projectStartStr') or proj.get('start_date', ''), lang)),
            (L['finish_date'], _fmt_date(summary.get('projectFinishStr', ''), lang)),
            (f"{L['ms_workdays']} / {L['ms_caldays']}", dur_display),
            (L['progress'], f"{summary.get('overallPercent', 0)}%"),
        ]
        if include_cost:
            kpis.append((L['total_cost'], f"{currency} {_fmt_num(cost.get('totalCost', 0))}"))
        kpis.append((L['task_stats'], f"{leaf_cnt} / {ms_cnt} / {crit_cnt}"))
        card_w = (usable_w - 20) / 3
        card_h = 48
        for idx, (lbl, val) in enumerate(kpis):
            row_k = idx // 3
            col_k = idx % 3
            cx = margin + col_k * (card_w + 10)
            cy = y - row_k * (card_h + 10)
            c.setFillColor(colors.HexColor('#F8FAFC'))
            c.setStrokeColor(colors.HexColor('#CBD5E1'))
            c.setLineWidth(0.7)
            c.roundRect(cx, cy - card_h, card_w, card_h, 4, fill=1, stroke=1)
            c.setFont(_FONT_NAME, 8.5)
            c.setFillColor(colors.HexColor('#64748B'))
            c.drawString(cx + 10, cy - 16, lbl)
            c.setFont(_FONT_BOLD, 13)
            c.setFillColor(colors.HexColor('#0F172A'))
            c.drawString(cx + 10, cy - 36, _truncate_text(c, val, card_w - 20, 13))

        y -= (card_h * 2 + 34)
        c.setFont(_FONT_NAME, 10)
        c.setFillColor(colors.HexColor('#334155'))
        c.drawString(margin, y, f"{L['workdays']}：{_format_workdays(proj.get('work_weekdays', '1111100'), L['weekdays'])}   |   {L['dpm']}：{proj.get('days_per_month', 22)}")
        y -= 24

        if excs:
            c.setFont(_FONT_NAME, 11)
            c.setFillColor(colors.HexColor('#1E293B'))
            c.drawString(margin, y, L['exceptions'])
            y -= 16
            ew = [160, 80, min(360, usable_w - 240)]
            c.setFillColor(colors.HexColor('#243B6B'))
            c.rect(margin, y - 16, sum(ew), 16, fill=1, stroke=0)
            c.setFillColor(colors.white)
            c.setFont(_FONT_NAME, 8.5)
            c.drawString(margin + 4, y - 12, L['exc_range'])
            c.drawString(margin + ew[0] + 4, y - 12, L['exc_type'])
            c.drawString(margin + ew[0] + ew[1] + 4, y - 12, L['exc_note'])
            y -= 16
            c.setFillColor(colors.HexColor('#1E293B'))
            for exc in excs:
                if y - 16 < bot_y:
                    break
                s_d = _fmt_date(exc.get('start_date', ''), lang)
                e_d = _fmt_date(exc.get('end_date', ''), lang)
                rng = s_d if s_d == e_d or not e_d else f'{s_d} ~ {e_d}'
                etype = L['holiday'] if exc.get('type') == 'holiday' else L['workday']
                c.setStrokeColor(colors.HexColor('#E2E8F0'))
                c.line(margin, y - 16, margin + sum(ew), y - 16)
                c.drawString(margin + 4, y - 12, rng)
                c.drawString(margin + ew[0] + 4, y - 12, etype)
                c.drawString(margin + ew[0] + ew[1] + 4, y - 12, _truncate_text(c, exc.get('note', ''), ew[2] - 8, 8.5))
                y -= 16

    # ── Chapter 2: WBS Work Plan Table ──
    if sections.get('wbs', True):
        if is_tracking:
            ratios = [0.04, 0.06, 0.25, 0.05, 0.08, 0.08, 0.08, 0.05, 0.08, 0.10, 0.08, 0.05]
            wbs_hdr = [
                L['col_id'], L['col_wbs'], L['col_name'], L['col_dur'],
                L['col_start'], L['col_finish'], L['col_actual'], L['col_pct'],
                L['col_pred'], L['col_role'], L['col_assignee'], L['col_float'],
            ]
            wbs_aligns = ['C', 'L', 'L', 'C', 'C', 'C', 'C', 'C', 'L', 'L', 'L', 'C']
        else:
            # Design phase: omit Actual Finish & % Complete columns
            ratios = [0.04, 0.06, 0.34, 0.06, 0.09, 0.09, 0.09, 0.10, 0.08, 0.05]
            wbs_hdr = [
                L['col_id'], L['col_wbs'], L['col_name'], L['col_dur'],
                L['col_start'], L['col_finish'],
                L['col_pred'], L['col_role'], L['col_assignee'], L['col_float'],
            ]
            wbs_aligns = ['C', 'L', 'L', 'C', 'C', 'C', 'L', 'L', 'L', 'C']

        col_w = [usable_w * r for r in ratios]
        wbs_rows = []
        for t in tasks:
            lvl = int(t.get('level', 1) or 1)
            is_sum = bool(t.get('isSummary'))
            is_ms = bool(t.get('is_milestone')) and not is_sum
            is_crit = bool(t.get('isCritical')) and not is_sum
            indent = '  ' * max(0, lvl - 1)
            name = f"{indent}{'◆ ' if is_ms else ''}{t.get('name', '')}"
            fs = 10 if lvl == 1 else (9 if lvl == 2 else 8)
            row_cells = [
                str(t.get('rowNum', '')),
                t.get('wbs', ''),
                name,
                str(t.get('duration', 1)),
                _fmt_date(t.get('startStr', ''), lang),
                _fmt_date(t.get('plannedFinishStr', ''), lang),
            ]
            if is_tracking:
                row_cells.extend([
                    _fmt_date(t.get('actual_finish', ''), lang),
                    f"{round(float(t.get('percentComplete', 0) or 0))}%",
                ])
            row_cells.extend([
                t.get('predecessorsStr', ''),
                '' if (is_sum or is_ms) else t.get('resourceTypeName', ''),
                '' if is_sum else t.get('resource_name', ''),
                str(t.get('totalFloat', 0)),
            ])
            wbs_rows.append({
                'is_summary': is_sum,
                'bg': '#EEF2F9' if is_sum else ('#FDECEC' if is_crit else ('#FEF7E6' if is_ms else None)),
                'fg': '#B91C1C' if is_crit else '#1E293B',
                'font_size': fs,
                'aligns': wbs_aligns,
                'cells': row_cells,
            })
        draw_simple_table(L['sec_wbs'], L['sec_wbs'], wbs_hdr, col_w, wbs_rows, row_h=17)

    # ── Chapter 3: Paper-oriented 2D Tiled Gantt Chart ──
    if sections.get('gantt', True) and tasks:
        _draw_pdf_gantt(
            c, start_page, L, lang, proj, tasks, links, summary, cfg,
            margin, top_y, bot_y, usable_w, is_tracking=is_tracking,
        )

    # ── Chapter 4: Milestone Timeline Chart Page + Milestone Table ──
    if sections.get('milestones', True):
        ms_tasks = [t for t in all_tasks if t.get('is_milestone') and not t.get('isSummary')]
        ms_tasks.sort(key=lambda x: (x.get('effectiveFinishStr') or x.get('plannedFinishStr') or '', x.get('rowNum', 0)))

        # Dedicated Milestone Timeline Chart page(s) using current milestone scale setting
        ms_scale_pct = int(cfg.get('milestone_scale_pct', 100) or 100)
        _draw_pdf_milestone_chart(
            c, start_page, draw_section_heading, L, lang, proj, ms_tasks, summary,
            margin, top_y, bot_y, usable_w, scale_pct=ms_scale_pct,
        )

        # Milestone Detail Table
        if is_tracking:
            col_w = [usable_w * r for r in [0.10, 0.42, 0.16, 0.16, 0.16]]
            ms_hdr = [L['col_wbs'], L['col_name'], L['col_finish'], L['col_actual'], L['col_status']]
            ms_aligns = ['L', 'L', 'C', 'C', 'C']
        else:
            col_w = [usable_w * r for r in [0.10, 0.56, 0.18, 0.16]]
            ms_hdr = [L['col_wbs'], L['col_name'], L['col_finish'], L['col_status']]
            ms_aligns = ['L', 'L', 'C', 'C']

        ms_rows = []
        for t in ms_tasks:
            cells = [
                t.get('wbs', ''),
                f"◆ {t.get('name', '')}",
                _fmt_date(t.get('plannedFinishStr', ''), lang),
            ]
            if is_tracking:
                cells.append(_fmt_date(t.get('actual_finish', ''), lang) or '—')
            cells.append(_ms_status_label(t, L))
            ms_rows.append({
                'aligns': ms_aligns,
                'fg': '#B91C1C' if (t.get('isDelayed') or t.get('isOverdue')) else '#1E293B',
                'cells': cells,
            })
        draw_simple_table(L['sec_ms'], L['sec_ms'], ms_hdr, col_w, ms_rows)

    # ── Chapter 5: Critical Path Report ──
    if sections.get('critical_path', True):
        crit_tasks = [t for t in all_tasks if t.get('isCritical') and not t.get('isSummary')]
        col_w = [usable_w * r for r in [0.08, 0.34, 0.08, 0.13, 0.13, 0.08, 0.16]]
        crit_rows = [{
            'fg': '#B91C1C',
            'aligns': ['L', 'L', 'C', 'C', 'C', 'C', 'L'],
            'cells': [
                t.get('wbs', ''),
                t.get('name', ''),
                str(t.get('duration', 1)),
                _fmt_date(t.get('startStr', ''), lang),
                _fmt_date(t.get('effectiveFinishStr') or t.get('plannedFinishStr', ''), lang),
                str(t.get('totalFloat', 0)),
                t.get('resource_name') or t.get('resourceTypeName') or '—',
            ],
        } for t in crit_tasks]
        draw_simple_table(L['sec_crit'], L['sec_crit'], [L['col_wbs'], L['col_name'], L['col_dur'], L['col_start'], L['col_finish'], L['col_float'], L['col_assignee']], col_w, crit_rows)

    # ── Chapter 6: Cost by Level 1 ──
    nre_items_pdf = payload.get('nre_costs') or cost.get('nreItems') or []
    include_nre_pdf = bool(cost.get('includeNre', False))
    nre_total_pdf = float(cost.get('nreTotal', 0) or 0)
    cost_view_mode = str(cfg.get('cost_view_mode', 'both')).lower()
    show_cost_l1 = cost_view_mode in ('by_l1', 'both')
    show_cost_role = cost_view_mode in ('by_resource', 'both')

    if include_cost and show_cost_l1 and sections.get('cost_by_l1', True):
        col_w = [usable_w * r for r in [0.28, 0.22, 0.11, 0.10, 0.14, 0.15]]
        c1_rows = []
        for grp in cost.get('byL1') or []:
            items = grp.get('items') or []
            if not items:
                continue
            for idx, it in enumerate(items):
                u_lbl = L['unit_month'] if it.get('unit') == 'month' else L['unit_day']
                c1_rows.append({
                    'aligns': ['L', 'L', 'R', 'C', 'R', 'R'],
                    'cells': [
                        f"{grp.get('wbs', '')} {grp.get('name', '')}" if idx == 0 else '',
                        it.get('name', ''),
                        _fmt_num(it.get('effort', 0)),
                        u_lbl,
                        f"{currency} {_fmt_num(it.get('rate', 0))}",
                        f"{currency} {_fmt_num(it.get('cost', 0))}",
                    ],
                })
            c1_rows.append({
                'bg': '#F1F5F9',
                'aligns': ['L', 'L', 'R', 'C', 'R', 'R'],
                'cells': ['', '', '', '', L['subtotal'], f"{currency} {_fmt_num(grp.get('subtotalCost', 0))}"],
            })
        if include_nre_pdf and nre_items_pdf:
            for idx, nc in enumerate(nre_items_pdf):
                c1_rows.append({
                    'aligns': ['L', 'L', 'R', 'C', 'R', 'R'],
                    'cells': [
                        L['nre_label'] if idx == 0 else '',
                        nc.get('category', ''),
                        '—',
                        '—',
                        nc.get('note', ''),
                        f"{currency} {_fmt_num(nc.get('amount', 0))}",
                    ],
                })
            c1_rows.append({
                'bg': '#F1F5F9',
                'aligns': ['L', 'L', 'R', 'C', 'R', 'R'],
                'cells': ['', '', '', '', L['subtotal'], f"{currency} {_fmt_num(nre_total_pdf)}"],
            })
        if c1_rows:
            c1_rows.append({
                'bg': '#DBEAFE',
                'bold': True,
                'font_size': 9.5,
                'aligns': ['L', 'L', 'R', 'C', 'R', 'R'],
                'cells': ['', '', '', '', L['grand_total'], f"{currency} {_fmt_num(cost.get('totalCost', 0))}"],
            })
        draw_simple_table(L['sec_cost_l1'], L['sec_cost_l1'], [L['col_l1'], L['col_role'], L['col_effort'], L['col_unit'], L['col_rate'], L['col_cost']], col_w, c1_rows)

    # ── Chapter 7: Cost by Resource Type ──
    if include_cost and show_cost_role and sections.get('cost_by_resource', True):
        col_w = [usable_w * r for r in [0.26, 0.14, 0.12, 0.16, 0.18, 0.14]]
        c2_rows = []
        for it in cost.get('byResource') or []:
            u_lbl = L['unit_month'] if it.get('unit') == 'month' else L['unit_day']
            c2_rows.append({
                'aligns': ['L', 'R', 'C', 'R', 'R', 'R'],
                'cells': [
                    it.get('name', ''),
                    _fmt_num(it.get('effort', 0)),
                    u_lbl,
                    f"{currency} {_fmt_num(it.get('rate', 0))}",
                    f"{currency} {_fmt_num(it.get('cost', 0))}",
                    f"{round(float(it.get('sharePct', 0) or 0), 1)}%",
                ],
            })
        if include_nre_pdf and nre_total_pdf > 0:
            tot_c = float(cost.get('totalCost', 0) or 0)
            nre_pct = (nre_total_pdf / tot_c * 100.0) if tot_c > 0 else 0.0
            c2_rows.append({
                'aligns': ['L', 'R', 'C', 'R', 'R', 'R'],
                'cells': [
                    L['nre_label'],
                    '—',
                    '—',
                    '—',
                    f"{currency} {_fmt_num(nre_total_pdf)}",
                    f"{round(nre_pct, 1)}%",
                ],
            })
        if c2_rows:
            c2_rows.append({
                'bg': '#DBEAFE',
                'bold': True,
                'font_size': 9.5,
                'aligns': ['L', 'R', 'C', 'R', 'R', 'R'],
                'cells': ['', '', '', L['grand_total'], f"{currency} {_fmt_num(cost.get('totalCost', 0))}", '100%' if float(cost.get('totalCost', 0) or 0) > 0 else '0%'],
            })
        draw_simple_table(L['sec_cost_role'], L['sec_cost_role'], [L['col_role'], L['col_effort'], L['col_unit'], L['col_rate'], L['col_cost'], L['col_share']], col_w, c2_rows)

    # ── Chapter 8: Notes Appendix (optional) ──
    if sections.get('notes_appendix', False):
        noted = [t for t in all_tasks if str(t.get('note', '') or '').strip()]
        col_w = [usable_w * r for r in [0.10, 0.28, 0.62]]
        note_rows = [{
            'aligns': ['L', 'L', 'L'],
            'cells': [t.get('wbs', ''), t.get('name', ''), str(t.get('note', '')).replace('\n', ' / ')],
        } for t in noted]
        draw_simple_table(L['sec_notes'], L['sec_notes'], [L['col_wbs'], L['col_name'], L['col_note']], col_w, note_rows, row_h=20)

    # Guard if user unchecked every section
    if first_page:
        start_page(proj.get('name', ''))

    c.save()
    return buf.getvalue()


def _draw_pdf_gantt(
    c, start_page, L, lang, proj, tasks, links, summary, cfg,
    margin, top_y, bot_y, usable_w, is_tracking: bool = False,
) -> None:
    """Draw 2D-tiled (rows x time pages) paper-oriented Gantt chart with legend."""
    col_defs = {
        'id': (L['col_id'], 24, 'C'),
        'wbs': (L['col_wbs'], 36, 'L'),
        'name': (L['col_name'], 140, 'L'),
        'duration': (L['col_dur'], 32, 'C'),
        'start': (L['col_start'], 52, 'C'),
        'finish': (L['col_finish'], 52, 'C'),
        'percent_complete': (L['col_pct'], 32, 'C'),
    }
    chosen_cols = [
        k for k in (cfg.get('gantt_columns') or ['id', 'wbs', 'name', 'duration', 'start', 'finish'])
        if k in col_defs and (is_tracking or k != 'percent_complete')
    ]
    if not chosen_cols:
        chosen_cols = ['id', 'name']

    left_w = sum(col_defs[k][1] for k in chosen_cols)
    if left_w > usable_w * 0.55:
        scale_f = (usable_w * 0.55) / left_w
        left_cols = [(k, col_defs[k][0], col_defs[k][1] * scale_f, col_defs[k][2]) for k in chosen_cols]
        left_w = sum(x[2] for x in left_cols)
    else:
        left_cols = [(k, col_defs[k][0], col_defs[k][1], col_defs[k][2]) for k in chosen_cols]

    chart_w = usable_w - left_w

    # Date range
    p_start = _parse_iso(summary.get('projectStartStr') or proj.get('start_date', '')) or date.today()
    p_end = _parse_iso(summary.get('projectFinishStr') or '') or p_start
    if cfg.get('date_range_mode') == 'custom':
        cs = _parse_iso(cfg.get('date_range_start', ''))
        ce = _parse_iso(cfg.get('date_range_end', ''))
        if cs:
            p_start = cs
        if ce and ce >= p_start:
            p_end = ce

    d_start = p_start - timedelta(days=1)
    d_end = p_end + timedelta(days=2)
    total_days = max(7, (d_end - d_start).days + 1)

    fit_mode = cfg.get('gantt_fit_mode', 'fit_1')
    if fit_mode == 'fit_n':
        col_pages = max(1, min(10, int(cfg.get('gantt_fit_pages', 2) or 2)))
    elif fit_mode == 'fixed':
        sc = cfg.get('gantt_scale', 'day')
        px = 14 if sc == 'day' else (6 if sc == 'week' else 2.2)
        col_pages = max(1, min(12, math.ceil((total_days * px) / chart_w)))
    else:
        col_pages = 1

    days_per_col_page = math.ceil(total_days / col_pages)
    legend_mode = cfg.get('legend_mode', 'every_page')
    legend_h = 22 if legend_mode == 'every_page' else 0
    hdr_h = 26
    row_h = 16
    avail_rows_h = (top_y - 24) - (bot_y + legend_h) - hdr_h
    rows_per_page = max(5, int(avail_rows_h // row_h))
    row_pages = max(1, math.ceil(len(tasks) / rows_per_page))

    def draw_legend(ly: float) -> None:
        c.setFillColor(colors.HexColor('#F8FAFC'))
        c.setStrokeColor(colors.HexColor('#CBD5E1'))
        c.setLineWidth(0.5)
        c.rect(margin, ly, usable_w, 18, fill=1, stroke=1)
        x = margin + 8
        c.setFont(_FONT_NAME, 7.5)
        c.setFillColor(colors.HexColor('#334155'))
        c.drawString(x, ly + 6, f"{L['legend']}：")
        x += 34
        items = [
            ('#4A78E0', L['leg_normal'], 'bar'),
            ('#DC2626', L['leg_crit'], 'bar'),
            ('#334155', L['leg_summary'], 'bar'),
            ('#D97706', L['leg_ms'], 'ms'),
        ]
        for hex_c, txt, kind in items:
            c.setFillColor(colors.HexColor(hex_c))
            if kind == 'ms':
                p = c.beginPath()
                p.moveTo(x + 4, ly + 13)
                p.lineTo(x + 8, ly + 9)
                p.lineTo(x + 4, ly + 5)
                p.lineTo(x, ly + 9)
                p.close()
                c.drawPath(p, fill=1, stroke=0)
                x += 12
            else:
                c.rect(x, ly + 6, 14, 6, fill=1, stroke=0)
                x += 18
            c.setFillColor(colors.HexColor('#334155'))
            c.drawString(x, ly + 6, txt)
            x += c.stringWidth(txt, _FONT_NAME, 7.5) + 18

    # Iterate column pages (time), then row pages (vertical)
    for cp in range(col_pages):
        seg_start = d_start + timedelta(days=cp * days_per_col_page)
        seg_days = min(days_per_col_page, (d_end - seg_start).days + 1)
        seg_end = seg_start + timedelta(days=max(1, seg_days) - 1)
        px_per_day = chart_w / max(1, seg_days)

        for rp in range(row_pages):
            tile_tag = f"R{rp + 1}/C{cp + 1}" if (row_pages > 1 or col_pages > 1) else ''
            y = start_page(L['sec_gantt'], f_right_extra=tile_tag)
            slice_tasks = tasks[rp * rows_per_page: (rp + 1) * rows_per_page]
            table_top = y - 6
            grid_bottom = table_top - hdr_h - len(slice_tasks) * row_h

            # Left columns header
            c.setFillColor(colors.HexColor('#243B6B'))
            c.rect(margin, table_top - hdr_h, left_w, hdr_h, fill=1, stroke=0)
            c.setFillColor(colors.white)
            c.setFont(_FONT_NAME, 8)
            x = margin
            for _, hdr_txt, cw, _ in left_cols:
                c.drawString(x + 3, table_top - hdr_h + 9, _truncate_text(c, hdr_txt, cw - 6, 8))
                x += cw

            # Right timescale header (Month top + Day/Week bottom)
            c.setFillColor(colors.HexColor('#334E85'))
            c.rect(margin + left_w, table_top - 13, chart_w, 13, fill=1, stroke=0)
            c.setFillColor(colors.HexColor('#47639E'))
            c.rect(margin + left_w, table_top - hdr_h, chart_w, 13, fill=1, stroke=0)

            # Month labels on top row
            cur_m = ''
            m_start_i = 0
            for i in range(seg_days + 1):
                cur_d = seg_start + timedelta(days=i)
                ym = cur_d.strftime('%Y-%m') if i < seg_days else ''
                if ym != cur_m:
                    if cur_m:
                        mx = margin + left_w + m_start_i * px_per_day
                        mw = (i - m_start_i) * px_per_day
                        c.setStrokeColor(colors.HexColor('#94A3B8'))
                        c.setLineWidth(0.4)
                        c.line(mx, table_top, mx, table_top - 13)
                        if mw >= 28:
                            c.setFillColor(colors.white)
                            c.setFont(_FONT_NAME, 7.5)
                            c.drawString(mx + 3, table_top - 10, cur_m)
                    cur_m = ym
                    m_start_i = i

            # Ticks & vertical gridlines
            step_days = 1 if px_per_day >= 12 else (7 if px_per_day >= 2.2 else 30)
            for i in range(0, seg_days, step_days):
                cur_d = seg_start + timedelta(days=i)
                gx = margin + left_w + i * px_per_day
                c.setStrokeColor(colors.HexColor('#E2E8F0'))
                c.setLineWidth(0.35)
                c.line(gx, table_top - hdr_h, gx, grid_bottom)
                c.setFillColor(colors.white)
                c.setFont(_FONT_NAME, 6.5)
                lbl = str(cur_d.day) if step_days == 1 else cur_d.strftime('%m/%d')
                c.drawString(gx + 2, table_top - hdr_h + 3, lbl)

            # Rows + bars
            for idx, t in enumerate(slice_tasks):
                ry = table_top - hdr_h - idx * row_h
                lvl = int(t.get('level', 1) or 1)
                is_sum = bool(t.get('isSummary'))
                is_ms = bool(t.get('is_milestone')) and not is_sum
                is_crit = bool(t.get('isCritical'))

                if is_sum:
                    c.setFillColor(colors.HexColor('#F1F5F9'))
                    c.rect(margin, ry - row_h, usable_w, row_h, fill=1, stroke=0)

                c.setStrokeColor(colors.HexColor('#E2E8F0'))
                c.setLineWidth(0.35)
                c.line(margin, ry - row_h, margin + usable_w, ry - row_h)

                # Left columns values
                c.setFillColor(colors.HexColor('#B91C1C' if (is_crit and not is_sum) else '#1E293B'))
                c.setFont(_FONT_NAME, 8 if lvl <= 2 else 7.5)
                x = margin
                for key, _, cw, al in left_cols:
                    if key == 'id':
                        v = str(t.get('rowNum', ''))
                    elif key == 'wbs':
                        v = t.get('wbs', '')
                    elif key == 'name':
                        v = ('  ' * max(0, lvl - 1)) + ('◆ ' if is_ms else '') + t.get('name', '')
                    elif key == 'duration':
                        v = str(t.get('duration', 1))
                    elif key == 'start':
                        v = _fmt_date(t.get('startStr', ''), lang)
                    elif key == 'finish':
                        v = _fmt_date(t.get('plannedFinishStr', ''), lang)
                    else:
                        v = f"{round(float(t.get('percentComplete', 0) or 0))}%"
                    txt = _truncate_text(c, v, cw - 6, 7.5)
                    if al == 'C':
                        c.drawCentredString(x + cw / 2, ry - row_h + 4.5, txt)
                    else:
                        c.drawString(x + 3, ry - row_h + 4.5, txt)
                    x += cw

                # Gantt bar clipped to [seg_start, seg_end]
                ts = _parse_iso(t.get('startStr', ''))
                te = _parse_iso(t.get('effectiveFinishStr') or t.get('plannedFinishStr', ''))
                if not ts or not te or te < seg_start or ts > seg_end:
                    continue

                vis_s = max(ts, seg_start)
                vis_e = min(te, seg_end)
                bx = margin + left_w + (vis_s - seg_start).days * px_per_day
                bw = max(3.5, ((vis_e - vis_s).days + 1) * px_per_day)
                cy = ry - row_h / 2

                if is_ms:
                    mx = bx + px_per_day / 2
                    r_sz = 4.5
                    c.setFillColor(colors.HexColor('#DC2626' if is_crit else '#D97706'))
                    p = c.beginPath()
                    p.moveTo(mx, cy + r_sz)
                    p.lineTo(mx + r_sz, cy)
                    p.lineTo(mx, cy - r_sz)
                    p.lineTo(mx - r_sz, cy)
                    p.close()
                    c.drawPath(p, fill=1, stroke=0)
                elif is_sum:
                    c.setFillColor(colors.HexColor('#334155'))
                    c.rect(bx, cy - 2, bw, 5, fill=1, stroke=0)
                    # Bracket tips
                    p1 = c.beginPath()
                    p1.moveTo(bx, cy - 2)
                    p1.lineTo(bx + 4, cy - 2)
                    p1.lineTo(bx, cy - 6)
                    p1.close()
                    c.drawPath(p1, fill=1, stroke=0)
                    p2 = c.beginPath()
                    p2.moveTo(bx + bw, cy - 2)
                    p2.lineTo(bx + bw - 4, cy - 2)
                    p2.lineTo(bx + bw, cy - 6)
                    p2.close()
                    c.drawPath(p2, fill=1, stroke=0)
                else:
                    base_hex = '#FCA5A5' if is_crit else '#93C5FD'
                    prog_hex = '#DC2626' if is_crit else '#2563EB'
                    c.setFillColor(colors.HexColor(base_hex))
                    c.rect(bx, cy - 4.5, bw, 9, fill=1, stroke=0)
                    pct = max(0.0, min(100.0, float(t.get('percentComplete', 0) or 0)))
                    if pct > 0:
                        c.setFillColor(colors.HexColor(prog_hex))
                        c.rect(bx, cy - 4.5, bw * (pct / 100.0), 9, fill=1, stroke=0)

            # Outer border
            c.setStrokeColor(colors.HexColor('#94A3B8'))
            c.setLineWidth(0.7)
            c.rect(margin, grid_bottom, usable_w, table_top - grid_bottom, fill=0, stroke=1)
            c.line(margin + left_w, table_top, margin + left_w, grid_bottom)

            if legend_mode == 'every_page':
                draw_legend(bot_y)

    if legend_mode == 'separate_page':
        y = start_page(L['legend'])
        y = draw_section_heading(y, f"{L['sec_gantt']} — {L['legend']}")
        draw_legend(y - 24)


def _draw_pdf_milestone_chart(
    c, start_page, draw_section_heading, L, lang, proj, ms_tasks, summary,
    margin, top_y, bot_y, usable_w, scale_pct: int = 100,
) -> None:
    """Draw dedicated vector Project Milestone Timeline chart page(s) respecting milestone_scale_pct."""
    scale_pct = max(30, min(250, int(scale_pct or 100)))
    scale_label = '比例尺' if lang == 'zh_TW' else 'Scale'

    p_start = _parse_iso(summary.get('projectStartStr') or proj.get('start_date', '')) or date.today()
    p_end = _parse_iso(summary.get('projectFinishStr') or '') or p_start
    work_days = int(summary.get('totalDuration', 0) or 0)
    cal_days = max(1, (p_end - p_start).days + 1) if (summary.get('projectFinishStr')) else 0
    period_str = f"{_fmt_date(p_start.strftime('%Y-%m-%d'), lang)} ~ {_fmt_date(p_end.strftime('%Y-%m-%d'), lang)}"

    def draw_header_and_legend(page_suffix: str = '') -> float:
        title = f"{L['sec_ms_chart']}{page_suffix}"
        y = start_page(title)
        y = draw_section_heading(y, title)

        # Summary bar (Period, Total Workdays, Total Calendar Days, Scale)
        bar_h = 24
        c.setFillColor(colors.HexColor('#F8FAFC'))
        c.setStrokeColor(colors.HexColor('#CBD5E1'))
        c.setLineWidth(0.7)
        c.roundRect(margin, y - bar_h, usable_w, bar_h, 4, fill=1, stroke=1)
        c.setFont(_FONT_NAME, 9)
        c.setFillColor(colors.HexColor('#1E293B'))
        sum_text = (
            f"{L['ms_period']}：{period_str}    |    "
            f"{L['ms_workdays']}：{work_days} {L['unit_workdays']}    |    "
            f"{L['ms_caldays']}：{cal_days} {L['unit_caldays']}    |    "
            f"{scale_label}：{scale_pct}%"
        )
        c.drawString(margin + 10, y - 16, sum_text)

        # Legend
        y -= (bar_h + 12)
        lx = margin + 4
        c.setFont(_FONT_NAME, 8)
        legend_items = [
            ('#16A34A', '#16A34A', L['status_done']),
            ('#FFFFFF', '#2563EB', L['status_upcoming']),
            ('#DC2626', '#DC2626', f"{L['status_delayed']} / {L['status_overdue']}"),
        ]
        for fill_hex, stroke_hex, txt in legend_items:
            c.setFillColor(colors.HexColor(fill_hex))
            c.setStrokeColor(colors.HexColor(stroke_hex))
            c.setLineWidth(1.2)
            p = c.beginPath()
            p.moveTo(lx + 4.5, y + 6)
            p.lineTo(lx + 9, y + 1.5)
            p.lineTo(lx + 4.5, y - 3)
            p.lineTo(lx, y + 1.5)
            p.close()
            c.drawPath(p, fill=1, stroke=1)
            c.setFillColor(colors.HexColor('#334155'))
            c.drawString(lx + 13, y - 1, txt)
            lx += c.stringWidth(txt, _FONT_NAME, 8) + 32
        return y

    if not ms_tasks:
        y = draw_header_and_legend()
        c.setFont(_FONT_NAME, 10)
        c.setFillColor(colors.HexColor('#64748B'))
        c.drawCentredString(margin + usable_w / 2, (y + bot_y) / 2, L['no_data'])
        return

    # Compute date bounds
    ms_dates = []
    for t in ms_tasks:
        d = _parse_iso(t.get('effectiveFinishStr') or t.get('plannedFinishStr', '')) or p_start
        ms_dates.append(d)

    min_d = min(p_start, min(ms_dates)) - timedelta(days=4)
    max_d = max(p_end, max(ms_dates)) + timedelta(days=6)
    span_days = max(14, (max_d - min_d).days)

    pad_x = 68.0
    page_axis_w = max(120.0, usable_w - 2 * pad_x)
    total_axis_w = page_axis_w * (scale_pct / 100.0)
    num_pages = 1 if scale_pct <= 100 else max(1, math.ceil(total_axis_w / page_axis_w))

    def day_to_vx(d: date) -> float:
        """Virtual X in [0, total_axis_w]."""
        return ((d - min_d).days / span_days) * total_axis_w

    # Pre-compute global non-overlapping vertical tier placement using exact string widths
    right_edge_by_lane: dict[str, float] = {}
    max_top_tier = 0
    max_bot_tier = 0

    def find_free_tier(side: str, left_x: float) -> int:
        tier = 0
        while True:
            key = f"{side}_{tier}"
            prev_r = right_edge_by_lane.get(key)
            if prev_r is None or left_x >= prev_r:
                return tier
            tier += 1

    placements = []
    for idx, (t, d) in enumerate(zip(ms_tasks, ms_dates)):
        vx = day_to_vx(d)
        name_txt = _truncate_text(c, t.get('name', ''), 160, 8.5)
        date_txt = _fmt_date(d.strftime('%Y-%m-%d'), lang)
        name_w = c.stringWidth(name_txt, _FONT_BOLD, 8.5)
        date_w = c.stringWidth(date_txt, _FONT_NAME, 7.5)
        half_w = max(name_w, date_w, 48.0) / 2.0 + 8.0
        left_x = vx - half_w
        right_x = vx + half_w

        pref_side = 'T' if (idx % 2 == 0) else 'B'
        alt_side = 'B' if pref_side == 'T' else 'T'
        pref_tier = find_free_tier(pref_side, left_x)
        alt_tier = find_free_tier(alt_side, left_x)

        if alt_tier + 1 < pref_tier:
            side, tier = alt_side, alt_tier
        else:
            side, tier = pref_side, pref_tier

        right_edge_by_lane[f"{side}_{tier}"] = right_x
        if side == 'T':
            max_top_tier = max(max_top_tier, tier)
        else:
            max_bot_tier = max(max_bot_tier, tier)

        placements.append({
            'task': t,
            'date': d,
            'vx': vx,
            'side': side,
            'tier': tier,
            'name_txt': name_txt,
            'date_txt': date_txt,
        })

    # Pre-compute month ticks
    month_dates = []
    cur_y, cur_m = min_d.year, min_d.month
    for _ in range(120):
        md = date(cur_y, cur_m, 1)
        if md > max_d:
            break
        if md >= min_d:
            month_dates.append(md)
        cur_m += 1
        if cur_m > 12:
            cur_m = 1
            cur_y += 1

    today_d = date.today()
    today_vx = day_to_vx(today_d) if (min_d <= today_d <= max_d) else None

    for p_idx in range(num_pages):
        suffix = f" ({p_idx + 1}/{num_pages})" if num_pages > 1 else ''
        y = draw_header_and_legend(suffix)

        chart_top = y - 14
        chart_bot = bot_y + 10
        chart_h = max(180.0, chart_top - chart_bot)
        axis_y = chart_bot + chart_h / 2.0

        # Chart frame
        c.setFillColor(colors.white)
        c.setStrokeColor(colors.HexColor('#E2E8F0'))
        c.setLineWidth(0.7)
        c.roundRect(margin, chart_bot, usable_w, chart_h, 4, fill=1, stroke=1)

        if num_pages == 1:
            slice_x0 = 0.0
            slice_x1 = total_axis_w
            origin_x = margin + (usable_w - total_axis_w) / 2.0
        else:
            slice_x0 = p_idx * page_axis_w
            slice_x1 = min(total_axis_w, (p_idx + 1) * page_axis_w)
            origin_x = margin + pad_x

        def vx_to_px(vx: float) -> float:
            return origin_x + (vx - slice_x0)

        # Dynamic vertical tier spacing so all tiers fit inside chart_h
        max_tiers_side = max(max_top_tier, max_bot_tier, 1)
        avail_half = max(60.0, (chart_h / 2.0) - 56.0)
        tier_step = min(38.0, max(22.0, avail_half / max(1, max_tiers_side)))

        # Clip to chart frame so labels/ticks never bleed outside
        c.saveState()
        clip_p = c.beginPath()
        clip_p.rect(margin + 1, chart_bot + 1, usable_w - 2, chart_h - 2)
        c.clipPath(clip_p, stroke=0, fill=0)

        # Horizontal axis line
        ax_l = vx_to_px(slice_x0) - (12 if p_idx == 0 else 0)
        ax_r = vx_to_px(slice_x1) + (12 if p_idx == num_pages - 1 else 0)
        c.setStrokeColor(colors.HexColor('#334155'))
        c.setLineWidth(2)
        c.line(ax_l, axis_y, ax_r, axis_y)

        # Month ticks within this page slice
        for md in month_dates:
            mvx = day_to_vx(md)
            if mvx < slice_x0 - 20 or mvx > slice_x1 + 20:
                continue
            mx = vx_to_px(mvx)
            c.setStrokeColor(colors.HexColor('#94A3B8'))
            c.setLineWidth(0.8)
            c.line(mx, axis_y - 5, mx, axis_y + 5)
            c.setFont(_FONT_NAME, 7.5)
            c.setFillColor(colors.HexColor('#64748B'))
            c.drawCentredString(mx, axis_y - 15, f"{md.year}/{md.month:02d}")

        # Today marker if inside this page slice
        if today_vx is not None and (slice_x0 - 10 <= today_vx <= slice_x1 + 10):
            tx = vx_to_px(today_vx)
            c.saveState()
            c.setStrokeColor(colors.HexColor('#DC2626'))
            c.setLineWidth(1)
            c.setDash(3, 3)
            c.line(tx, chart_bot + 10, tx, chart_top - 16)
            c.restoreState()
            c.setFont(_FONT_BOLD, 7.5)
            c.setFillColor(colors.HexColor('#DC2626'))
            c.drawCentredString(tx, chart_top - 12, 'TODAY')

        # Plot milestones belonging to this page slice
        for pl in placements:
            vx = pl['vx']
            in_slice = (
                (slice_x0 <= vx <= slice_x1) if p_idx == num_pages - 1
                else (slice_x0 <= vx < slice_x1)
            )
            if not in_slice:
                continue

            cx = vx_to_px(vx)
            is_top = pl['side'] == 'T'
            direction = 1 if is_top else -1  # ReportLab Y increases upward
            base_stem = 28.0 if is_top else 34.0
            stem_len = base_stem + pl['tier'] * tier_step
            tip_y = axis_y + direction * stem_len

            t = pl['task']
            is_delayed = bool(t.get('isDelayed'))
            is_overdue = bool(t.get('isOverdue'))
            is_done = float(t.get('percentComplete', 0) or 0) >= 100
            if is_delayed:
                fill_c, stroke_c, txt_c = '#DC2626', '#DC2626', '#B91C1C'
            elif is_done:
                fill_c, stroke_c, txt_c = '#16A34A', '#16A34A', '#15803D'
            elif is_overdue:
                fill_c, stroke_c, txt_c = '#FFFFFF', '#DC2626', '#B91C1C'
            else:
                fill_c, stroke_c, txt_c = '#FFFFFF', '#2563EB', '#1E293B'

            # Override label, stem, and diamond colors if user selected a series color for this milestone
            ms_color_map = {
                'amber': '#B45309',
                'cyan': '#0369A1',
                'emerald': '#15803D',
                'magenta': '#BE185D',
            }
            custom_c = ms_color_map.get(str(t.get('milestone_color', '') or '').strip())
            if custom_c:
                txt_c = custom_c
                stroke_c = custom_c
                fill_c = custom_c if (is_done or is_delayed) else '#FFFFFF'

            r_sz = 6.5
            # Stem
            c.setStrokeColor(colors.HexColor(stroke_c))
            c.setLineWidth(1)
            c.line(cx, axis_y + direction * r_sz, cx, tip_y)

            # Diamond node
            c.setFillColor(colors.HexColor(fill_c))
            c.setStrokeColor(colors.HexColor(stroke_c))
            c.setLineWidth(1.6)
            p = c.beginPath()
            p.moveTo(cx, axis_y + r_sz)
            p.lineTo(cx + r_sz, axis_y)
            p.lineTo(cx, axis_y - r_sz)
            p.lineTo(cx - r_sz, axis_y)
            p.close()
            c.drawPath(p, fill=1, stroke=1)

            # Label & Date
            if is_top:
                name_y = tip_y + 12
                date_y = tip_y + 2
            else:
                name_y = tip_y - 10
                date_y = tip_y - 20

            c.setFont(_FONT_BOLD, 8.5)
            c.setFillColor(colors.HexColor(txt_c))
            c.drawCentredString(cx, name_y, pl['name_txt'])
            c.setFont(_FONT_NAME, 7.5)
            c.setFillColor(colors.HexColor('#64748B'))
            c.drawCentredString(cx, date_y, pl['date_txt'])

        c.restoreState()
