"""SQLite database access layer for Personal Projects module (no encryption)."""
from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime
from typing import Any

from config import DATA_DIR

DB_NAME = 'projects.db'

DEFAULT_EXPORT_SETTINGS: dict[str, Any] = {
    'gantt_left_label': 'none',
    'gantt_view_scale': 'day',
    'gantt_px_per_day': 26,
    'wbs_phase': 'design',
    'include_nre_in_total': True,
    'cost_view_mode': 'by_l1',
    'paper_size': 'A3',
    'orientation': 'landscape',
    'sections': {
        'cover': True,
        'wbs': True,
        'gantt': True,
        'milestones': True,
        'critical_path': True,
        'cost_by_l1': True,
        'cost_by_resource': True,
        'notes_appendix': False,
    },
    'gantt_columns': ['id', 'wbs', 'name', 'duration', 'start', 'finish', 'percent_complete'],
    'gantt_fit_mode': 'fit_1',
    'gantt_fit_pages': 1,
    'gantt_scale': 'day',
    'date_range_mode': 'all',
    'date_range_start': '',
    'date_range_end': '',
    'expand_mode': 'all',
    'header_left': '',
    'header_center': '',
    'header_right': '',
    'footer_left': '',
    'footer_center': '',
    'footer_right': '',
    'legend_mode': 'every_page',
}


def get_db_path() -> str:
    return os.path.join(DATA_DIR, DB_NAME)


def _connect() -> sqlite3.Connection:
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(get_db_path())
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys = ON')
    return conn


def init_projects_db() -> None:
    """Initialize projects.db and create all tables if they do not exist."""
    conn = _connect()
    try:
        conn.executescript('''
            CREATE TABLE IF NOT EXISTS projects (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                name             TEXT NOT NULL,
                start_date       TEXT NOT NULL,
                work_weekdays    TEXT NOT NULL DEFAULT '1111100',
                days_per_month   REAL NOT NULL DEFAULT 22,
                currency         TEXT NOT NULL DEFAULT 'USD',
                export_settings  TEXT NOT NULL DEFAULT '{}',
                created_at       TEXT DEFAULT (datetime('now')),
                updated_at       TEXT DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS calendar_exceptions (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id  INTEGER NOT NULL,
                start_date  TEXT NOT NULL,
                end_date    TEXT NOT NULL,
                type        TEXT NOT NULL, -- 'holiday' / 'workday'
                note        TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS resource_types (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id  INTEGER NOT NULL,
                name        TEXT NOT NULL,
                unit        TEXT NOT NULL DEFAULT 'month', -- 'month' / 'day'
                rate        REAL NOT NULL DEFAULT 0,
                note        TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id                INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id        INTEGER NOT NULL,
                parent_id         INTEGER,
                sort_order        INTEGER NOT NULL DEFAULT 0,
                name              TEXT NOT NULL DEFAULT '',
                duration          INTEGER NOT NULL DEFAULT 1,
                manual_start      TEXT NOT NULL DEFAULT '',
                actual_finish     TEXT NOT NULL DEFAULT '',
                percent_complete  REAL NOT NULL DEFAULT 0,
                resource_type_id  INTEGER,
                resource_name     TEXT NOT NULL DEFAULT '',
                units             REAL NOT NULL DEFAULT 1.0,
                is_milestone      INTEGER NOT NULL DEFAULT 0,
                collapsed         INTEGER NOT NULL DEFAULT 0,
                note              TEXT NOT NULL DEFAULT '',
                milestone_color   TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY (parent_id) REFERENCES tasks(id) ON DELETE SET NULL,
                FOREIGN KEY (resource_type_id) REFERENCES resource_types(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS task_links (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id      INTEGER NOT NULL,
                predecessor_id  INTEGER NOT NULL,
                successor_id    INTEGER NOT NULL,
                type            TEXT NOT NULL DEFAULT 'FS', -- FS / SS / FF / SF
                lag_days        INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY (predecessor_id) REFERENCES tasks(id) ON DELETE CASCADE,
                FOREIGN KEY (successor_id) REFERENCES tasks(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS nre_costs (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id  INTEGER NOT NULL,
                category    TEXT NOT NULL,
                amount      REAL NOT NULL DEFAULT 0,
                note        TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_cal_exc_project ON calendar_exceptions(project_id);
            CREATE INDEX IF NOT EXISTS idx_res_types_project ON resource_types(project_id);
            CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, sort_order);
            CREATE INDEX IF NOT EXISTS idx_task_links_project ON task_links(project_id);
            CREATE INDEX IF NOT EXISTS idx_nre_costs_project ON nre_costs(project_id);
        ''')
        # Schema migration for existing projects.db files
        task_cols = {row['name'] for row in conn.execute('PRAGMA table_info(tasks)').fetchall()}
        if 'milestone_color' not in task_cols:
            conn.execute("ALTER TABLE tasks ADD COLUMN milestone_color TEXT NOT NULL DEFAULT ''")
        conn.commit()
    finally:
        conn.close()


def list_projects() -> list[dict]:
    """Return summary list of all projects ordered by updated_at DESC."""
    init_projects_db()
    conn = _connect()
    try:
        rows = conn.execute('''
            SELECT p.id, p.name, p.start_date, p.work_weekdays, p.days_per_month,
                   p.currency, p.created_at, p.updated_at,
                   (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
                   (SELECT COUNT(*) FROM resource_types r WHERE r.project_id = p.id) AS resource_count
            FROM projects p
            ORDER BY p.updated_at DESC, p.id DESC
        ''').fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def create_project(
    name: str,
    start_date: str,
    work_weekdays: str = '1111100',
    days_per_month: float = 22.0,
    currency: str = 'USD',
    copy_rates_from_id: int | None = None,
) -> int:
    """Create a new project, optionally copying resource_types from an existing project."""
    init_projects_db()
    now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    conn = _connect()
    try:
        cur = conn.execute(
            '''INSERT INTO projects
               (name, start_date, work_weekdays, days_per_month, currency, export_settings, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
            (
                name,
                start_date,
                work_weekdays,
                days_per_month,
                currency,
                json.dumps(DEFAULT_EXPORT_SETTINGS, ensure_ascii=False),
                now_str,
                now_str,
            ),
        )
        new_id = cur.lastrowid

        if copy_rates_from_id is not None:
            rates = conn.execute(
                'SELECT name, unit, rate, note FROM resource_types WHERE project_id = ? ORDER BY id ASC',
                (copy_rates_from_id,),
            ).fetchall()
            for r in rates:
                conn.execute(
                    '''INSERT INTO resource_types (project_id, name, unit, rate, note)
                       VALUES (?, ?, ?, ?, ?)''',
                    (new_id, r['name'], r['unit'], r['rate'], r['note']),
                )

        conn.commit()
        return new_id
    finally:
        conn.close()


def copy_project(
    project_id: int,
    new_name: str | None = None,
    clear_progress: bool = False,
) -> int | None:
    """Deep-copy an entire project (calendar, resource_types, tasks, links) in one transaction.
    When clear_progress is True, resets actual_finish='' and percent_complete=0 on all copied tasks."""
    init_projects_db()
    conn = _connect()
    try:
        src = conn.execute('SELECT * FROM projects WHERE id = ?', (project_id,)).fetchone()
        if not src:
            return None

        now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        target_name = (new_name or '').strip() or f"{src['name']} (Copy)"

        cur = conn.execute(
            '''INSERT INTO projects
               (name, start_date, work_weekdays, days_per_month, currency, export_settings, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
            (
                target_name,
                src['start_date'],
                src['work_weekdays'],
                src['days_per_month'],
                src['currency'],
                src['export_settings'],
                now_str,
                now_str,
            ),
        )
        new_pid = cur.lastrowid

        # Copy calendar exceptions
        excs = conn.execute(
            'SELECT start_date, end_date, type, note FROM calendar_exceptions WHERE project_id = ? ORDER BY id ASC',
            (project_id,),
        ).fetchall()
        for e in excs:
            conn.execute(
                '''INSERT INTO calendar_exceptions (project_id, start_date, end_date, type, note)
                   VALUES (?, ?, ?, ?, ?)''',
                (new_pid, e['start_date'], e['end_date'], e['type'], e['note']),
            )

        # Copy resource_types and build old_id -> new_id map
        res_map: dict[int, int] = {}
        resources = conn.execute(
            'SELECT id, name, unit, rate, note FROM resource_types WHERE project_id = ? ORDER BY id ASC',
            (project_id,),
        ).fetchall()
        for r in resources:
            rcur = conn.execute(
                '''INSERT INTO resource_types (project_id, name, unit, rate, note)
                   VALUES (?, ?, ?, ?, ?)''',
                (new_pid, r['name'], r['unit'], r['rate'], r['note']),
            )
            res_map[r['id']] = rcur.lastrowid

        # Copy tasks (first pass without parent_id, second pass wire parent_id)
        task_map: dict[int, int] = {}
        tasks = conn.execute(
            'SELECT * FROM tasks WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
            (project_id,),
        ).fetchall()
        for t in tasks:
            mapped_res = res_map.get(t['resource_type_id']) if t['resource_type_id'] is not None else None
            actual_finish = '' if clear_progress else t['actual_finish']
            percent_complete = 0.0 if clear_progress else t['percent_complete']
            tcur = conn.execute(
                '''INSERT INTO tasks
                   (project_id, parent_id, sort_order, name, duration, manual_start, actual_finish,
                    percent_complete, resource_type_id, resource_name, units, is_milestone, collapsed, note, milestone_color)
                   VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                (
                    new_pid,
                    t['sort_order'],
                    t['name'],
                    t['duration'],
                    t['manual_start'],
                    actual_finish,
                    percent_complete,
                    mapped_res,
                    t['resource_name'],
                    t['units'],
                    t['is_milestone'],
                    t['collapsed'],
                    t['note'],
                    t['milestone_color'] if 'milestone_color' in t.keys() else '',
                ),
            )
            task_map[t['id']] = tcur.lastrowid

        for t in tasks:
            if t['parent_id'] is not None and t['parent_id'] in task_map:
                conn.execute(
                    'UPDATE tasks SET parent_id = ? WHERE id = ?',
                    (task_map[t['parent_id']], task_map[t['id']]),
                )

        # Copy task links
        links = conn.execute(
            'SELECT predecessor_id, successor_id, type, lag_days FROM task_links WHERE project_id = ? ORDER BY id ASC',
            (project_id,),
        ).fetchall()
        for lk in links:
            p_new = task_map.get(lk['predecessor_id'])
            s_new = task_map.get(lk['successor_id'])
            if p_new is not None and s_new is not None:
                conn.execute(
                    '''INSERT INTO task_links (project_id, predecessor_id, successor_id, type, lag_days)
                       VALUES (?, ?, ?, ?, ?)''',
                    (new_pid, p_new, s_new, lk['type'], lk['lag_days']),
                )

        # Copy other NRE costs
        nres = conn.execute(
            'SELECT category, amount, note FROM nre_costs WHERE project_id = ? ORDER BY id ASC',
            (project_id,),
        ).fetchall()
        for nc in nres:
            conn.execute(
                'INSERT INTO nre_costs (project_id, category, amount, note) VALUES (?, ?, ?, ?)',
                (new_pid, nc['category'], nc['amount'], nc['note']),
            )

        conn.commit()
        return new_pid
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def delete_project(project_id: int) -> bool:
    """Delete a project and all cascaded records."""
    init_projects_db()
    conn = _connect()
    try:
        cur = conn.execute('DELETE FROM projects WHERE id = ?', (project_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def get_project_full(project_id: int) -> dict | None:
    """Load complete project data (project, calendar_exceptions, resource_types, tasks, task_links)."""
    init_projects_db()
    conn = _connect()
    try:
        proj_row = conn.execute('SELECT * FROM projects WHERE id = ?', (project_id,)).fetchone()
        if not proj_row:
            return None

        proj = dict(proj_row)
        try:
            stored_export = json.loads(proj.get('export_settings') or '{}')
        except (TypeError, ValueError):
            stored_export = {}
        merged_export = {**DEFAULT_EXPORT_SETTINGS, **stored_export}
        if isinstance(stored_export.get('sections'), dict):
            merged_export['sections'] = {**DEFAULT_EXPORT_SETTINGS['sections'], **stored_export['sections']}
        proj['export_settings'] = merged_export

        excs = conn.execute(
            'SELECT id, start_date, end_date, type, note FROM calendar_exceptions WHERE project_id = ? ORDER BY start_date ASC, id ASC',
            (project_id,),
        ).fetchall()
        resources = conn.execute(
            'SELECT id, name, unit, rate, note FROM resource_types WHERE project_id = ? ORDER BY id ASC',
            (project_id,),
        ).fetchall()
        tasks = conn.execute(
            '''SELECT id, parent_id, sort_order, name, duration, manual_start, actual_finish,
                      percent_complete, resource_type_id, resource_name, units, is_milestone, collapsed, note, milestone_color
               FROM tasks WHERE project_id = ? ORDER BY sort_order ASC, id ASC''',
            (project_id,),
        ).fetchall()
        links = conn.execute(
            'SELECT id, predecessor_id, successor_id, type, lag_days FROM task_links WHERE project_id = ? ORDER BY id ASC',
            (project_id,),
        ).fetchall()
        nres = conn.execute(
            'SELECT id, category, amount, note FROM nre_costs WHERE project_id = ? ORDER BY id ASC',
            (project_id,),
        ).fetchall()

        return {
            'project': proj,
            'calendar_exceptions': [dict(r) for r in excs],
            'resource_types': [dict(r) for r in resources],
            'tasks': [dict(r) for r in tasks],
            'task_links': [dict(r) for r in links],
            'nre_costs': [dict(r) for r in nres],
        }
    finally:
        conn.close()


def save_project_full(project_id: int, payload: dict[str, Any]) -> dict | None:
    """Atomically save the entire project payload in a single SQLite transaction."""
    init_projects_db()
    conn = _connect()
    try:
        existing = conn.execute('SELECT id FROM projects WHERE id = ?', (project_id,)).fetchone()
        if not existing:
            return None

        proj_in = payload.get('project') or {}
        name = str(proj_in.get('name', '')).strip()
        start_date = str(proj_in.get('start_date', '')).strip()
        work_weekdays = str(proj_in.get('work_weekdays', '1111100')).strip()
        if len(work_weekdays) != 7 or any(c not in ('0', '1') for c in work_weekdays):
            raise ValueError('Invalid work_weekdays')
        if not name or not start_date:
            raise ValueError('Project name and start_date are required')

        days_per_month = float(proj_in.get('days_per_month', 22))
        if days_per_month <= 0:
            raise ValueError('days_per_month must be positive')

        currency = str(proj_in.get('currency', 'USD')).strip() or 'USD'
        export_settings = proj_in.get('export_settings')
        if not isinstance(export_settings, dict):
            export_settings = DEFAULT_EXPORT_SETTINGS

        now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')

        conn.execute('BEGIN')

        conn.execute(
            '''UPDATE projects
               SET name = ?, start_date = ?, work_weekdays = ?, days_per_month = ?,
                   currency = ?, export_settings = ?, updated_at = ?
               WHERE id = ?''',
            (
                name,
                start_date,
                work_weekdays,
                days_per_month,
                currency,
                json.dumps(export_settings, ensure_ascii=False),
                now_str,
                project_id,
            ),
        )

        # 1. Replace calendar_exceptions
        conn.execute('DELETE FROM calendar_exceptions WHERE project_id = ?', (project_id,))
        for exc in payload.get('calendar_exceptions') or []:
            e_start = str(exc.get('start_date', '')).strip()
            e_end = str(exc.get('end_date', '')).strip() or e_start
            e_type = str(exc.get('type', 'holiday')).strip()
            if e_type not in ('holiday', 'workday'):
                raise ValueError('Invalid exception type')
            if not e_start:
                continue
            if e_end < e_start:
                raise ValueError('Exception end_date before start_date')
            e_note = str(exc.get('note', '')).strip()
            conn.execute(
                '''INSERT INTO calendar_exceptions (project_id, start_date, end_date, type, note)
                   VALUES (?, ?, ?, ?, ?)''',
                (project_id, e_start, e_end, e_type, e_note),
            )

        # 2. Replace task_links, tasks, resource_types (respecting FK order)
        conn.execute('DELETE FROM task_links WHERE project_id = ?', (project_id,))
        conn.execute('DELETE FROM tasks WHERE project_id = ?', (project_id,))
        conn.execute('DELETE FROM resource_types WHERE project_id = ?', (project_id,))

        # Re-insert resource_types and map client_id -> new db id
        res_id_map: dict[str, int] = {}
        for r in payload.get('resource_types') or []:
            r_name = str(r.get('name', '')).strip()
            if not r_name:
                continue
            r_unit = str(r.get('unit', 'month')).strip()
            if r_unit not in ('month', 'day'):
                r_unit = 'month'
            r_rate = float(r.get('rate', 0) or 0)
            r_note = str(r.get('note', '')).strip()
            rcur = conn.execute(
                '''INSERT INTO resource_types (project_id, name, unit, rate, note)
                   VALUES (?, ?, ?, ?, ?)''',
                (project_id, r_name, r_unit, r_rate, r_note),
            )
            if r.get('id') is not None:
                res_id_map[str(r['id'])] = rcur.lastrowid

        # Re-insert tasks (pass 1: insert without parent_id, map client_id -> new db id)
        task_id_map: dict[str, int] = {}
        tasks_in = payload.get('tasks') or []
        for idx, t in enumerate(tasks_in):
            raw_res_id = t.get('resource_type_id')
            mapped_res_id = res_id_map.get(str(raw_res_id)) if raw_res_id not in (None, '') else None
            is_ms = 1 if t.get('is_milestone') else 0
            dur = 1 if is_ms else max(1, int(round(float(t.get('duration', 1) or 1))))
            pct = max(0.0, min(100.0, float(t.get('percent_complete', 0) or 0)))
            units = max(0.0, float(t.get('units', 1.0) if t.get('units') not in (None, '') else 1.0))
            ms_color = str(t.get('milestone_color', '') or '').strip()
            if ms_color not in ('', 'amber', 'cyan', 'emerald', 'magenta'):
                ms_color = ''
            tcur = conn.execute(
                '''INSERT INTO tasks
                   (project_id, parent_id, sort_order, name, duration, manual_start, actual_finish,
                    percent_complete, resource_type_id, resource_name, units, is_milestone, collapsed, note, milestone_color)
                   VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                (
                    project_id,
                    idx,
                    str(t.get('name', '')).strip(),
                    dur,
                    str(t.get('manual_start', '') or '').strip(),
                    str(t.get('actual_finish', '') or '').strip(),
                    pct,
                    mapped_res_id,
                    str(t.get('resource_name', '') or '').strip(),
                    units,
                    is_ms,
                    1 if t.get('collapsed') else 0,
                    str(t.get('note', '') or ''),
                    ms_color,
                ),
            )
            if t.get('id') is not None:
                task_id_map[str(t['id'])] = tcur.lastrowid

        # Pass 2: wire parent_id
        for t in tasks_in:
            if t.get('id') is None:
                continue
            raw_parent = t.get('parent_id')
            if raw_parent not in (None, ''):
                new_tid = task_id_map.get(str(t['id']))
                new_pid = task_id_map.get(str(raw_parent))
                if new_tid is not None and new_pid is not None and new_tid != new_pid:
                    conn.execute('UPDATE tasks SET parent_id = ? WHERE id = ?', (new_pid, new_tid))

        # Re-insert task_links
        for lk in payload.get('task_links') or []:
            p_new = task_id_map.get(str(lk.get('predecessor_id')))
            s_new = task_id_map.get(str(lk.get('successor_id')))
            l_type = str(lk.get('type', 'FS')).upper()
            if l_type not in ('FS', 'SS', 'FF', 'SF'):
                l_type = 'FS'
            lag = int(lk.get('lag_days', 0) or 0)
            if p_new is not None and s_new is not None and p_new != s_new:
                conn.execute(
                    '''INSERT INTO task_links (project_id, predecessor_id, successor_id, type, lag_days)
                       VALUES (?, ?, ?, ?, ?)''',
                    (project_id, p_new, s_new, l_type, lag),
                )

        # Replace nre_costs
        conn.execute('DELETE FROM nre_costs WHERE project_id = ?', (project_id,))
        for nc in payload.get('nre_costs') or []:
            cat = str(nc.get('category', '')).strip()
            if not cat:
                continue
            amt = float(nc.get('amount', 0) or 0)
            note = str(nc.get('note', '') or '').strip()
            conn.execute(
                'INSERT INTO nre_costs (project_id, category, amount, note) VALUES (?, ?, ?, ?)',
                (project_id, cat, amt, note),
            )

        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return get_project_full(project_id)
