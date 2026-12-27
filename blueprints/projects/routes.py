"""Personal Projects Blueprint — routes and JSON API endpoints."""
from __future__ import annotations

from datetime import datetime
from io import BytesIO
import json
import os
import re
import shutil
import sqlite3
import tempfile
import zipfile
from flask import Blueprint, Response, jsonify, redirect, render_template, request, send_file, url_for

import config
from blueprints.projects.exporter import build_excel_bytes, build_pdf_bytes

from blueprints.projects.models import (
    copy_project,
    create_project,
    delete_project,
    get_db_path,
    get_project_full,
    init_projects_db,
    list_projects,
    save_project_full,
)
from i18n import t

projects_bp = Blueprint('projects', __name__, url_prefix='/projects')


@projects_bp.route('/')
def index():
    """Render the project list page."""
    init_projects_db()
    return render_template('projects/list.html')


@projects_bp.route('/<int:project_id>')
def workspace(project_id: int):
    """Render the single-page project workspace."""
    init_projects_db()
    data = get_project_full(project_id)
    if not data:
        return redirect(url_for('projects.index'))
    return render_template('projects/workspace.html', project_id=project_id, project_name=data['project']['name'])


@projects_bp.route('/api/list', methods=['GET'])
def api_list_projects():
    """Return all projects summary."""
    return jsonify(list_projects())


@projects_bp.route('/api/create', methods=['POST'])
def api_create_project():
    """Create a new project."""
    data = request.get_json() or {}
    name = str(data.get('name', '')).strip()
    start_date = str(data.get('start_date', '')).strip() or datetime.now().strftime('%Y-%m-%d')
    work_weekdays = str(data.get('work_weekdays', '1111100')).strip()
    currency = str(data.get('currency', 'USD')).strip() or 'USD'

    if not name:
        return jsonify({'error': t('projects.api.name_required')}), 400
    if len(work_weekdays) != 7 or any(c not in ('0', '1') for c in work_weekdays):
        return jsonify({'error': t('projects.api.invalid_data')}), 400

    try:
        days_per_month = float(data.get('days_per_month', 22))
        if days_per_month <= 0:
            raise ValueError('days_per_month <= 0')
    except (TypeError, ValueError):
        return jsonify({'error': t('projects.api.invalid_data')}), 400

    copy_rates_from = data.get('copy_rates_from_id')
    copy_rates_from_id = None
    if copy_rates_from not in (None, ''):
        try:
            copy_rates_from_id = int(copy_rates_from)
        except (TypeError, ValueError):
            return jsonify({'error': t('projects.api.invalid_data')}), 400

    new_id = create_project(
        name=name,
        start_date=start_date,
        work_weekdays=work_weekdays,
        days_per_month=days_per_month,
        currency=currency,
        copy_rates_from_id=copy_rates_from_id,
    )
    return jsonify({'id': new_id}), 201


@projects_bp.route('/api/<int:project_id>/copy', methods=['POST'])
def api_copy_project(project_id: int):
    """Deep-copy an existing project, optionally clearing actual_finish & percent_complete."""
    data = request.get_json(silent=True) or {}
    new_name = data.get('name')
    clear_progress = bool(data.get('clear_progress', False))
    new_id = copy_project(project_id, new_name=new_name, clear_progress=clear_progress)
    if new_id is None:
        return jsonify({'error': t('projects.api.not_found')}), 404
    return jsonify({'id': new_id}), 201


@projects_bp.route('/api/<int:project_id>', methods=['DELETE'])
def api_delete_project(project_id: int):
    """Delete a project."""
    if not delete_project(project_id):
        return jsonify({'error': t('projects.api.not_found')}), 404
    return jsonify({'success': True})


@projects_bp.route('/api/<int:project_id>', methods=['GET'])
def api_get_project(project_id: int):
    """Fetch complete project JSON."""
    data = get_project_full(project_id)
    if not data:
        return jsonify({'error': t('projects.api.not_found')}), 404
    return jsonify(data)


@projects_bp.route('/api/<int:project_id>', methods=['PUT'])
def api_save_project(project_id: int):
    """Atomically save complete project JSON."""
    payload = request.get_json()
    if not isinstance(payload, dict):
        return jsonify({'error': t('projects.api.invalid_data')}), 400
    try:
        updated = save_project_full(project_id, payload)
    except ValueError as exc:
        return jsonify({'error': str(exc)}), 400
    except Exception as exc:
        return jsonify({'error': str(exc)}), 500

    if not updated:
        return jsonify({'error': t('projects.api.not_found')}), 404
    return jsonify(updated)


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', '_', str(name or 'project')).strip()
    return cleaned or 'project'


@projects_bp.route('/api/export/xlsx', methods=['POST'])
def api_export_xlsx():
    """Generate Excel (.xlsx) workbook from computed project snapshot."""
    payload = request.get_json()
    if not isinstance(payload, dict):
        return jsonify({'error': t('projects.api.invalid_data')}), 400
    try:
        xlsx_bytes = build_excel_bytes(payload)
        proj_name = _safe_filename((payload.get('project') or {}).get('name', 'project'))
        stamp = datetime.now().strftime('%Y%m%d')
        return send_file(
            BytesIO(xlsx_bytes),
            mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            as_attachment=True,
            download_name=f'{proj_name}_{stamp}.xlsx',
        )
    except Exception as exc:
        return jsonify({'error': str(exc)}), 500


@projects_bp.route('/api/export/pdf', methods=['POST'])
def api_export_pdf():
    """Generate paper-oriented PDF from computed project snapshot."""
    payload = request.get_json(silent=True)
    if payload is None and 'payload' in request.form:
        try:
            payload = json.loads(request.form['payload'])
        except (TypeError, ValueError):
            payload = None
    if not isinstance(payload, dict):
        return jsonify({'error': t('projects.api.invalid_data')}), 400
    try:
        pdf_bytes = build_pdf_bytes(payload)
        proj_name = _safe_filename((payload.get('project') or {}).get('name', 'project'))
        stamp = datetime.now().strftime('%Y%m%d')
        preview = request.args.get('preview') == '1'
        if preview:
            return Response(
                pdf_bytes,
                mimetype='application/pdf',
                headers={'Content-Disposition': 'inline'},
            )
        return send_file(
            BytesIO(pdf_bytes),
            mimetype='application/pdf',
            as_attachment=True,
            download_name=f'{proj_name}_{stamp}.pdf',
        )
    except Exception as exc:
        return jsonify({'error': str(exc)}), 500


@projects_bp.route('/api/export/all', methods=['POST'])
def api_export_all():
    """Generate a ZIP containing both .xlsx and .pdf from the exact same snapshot."""
    payload = request.get_json()
    if not isinstance(payload, dict):
        return jsonify({'error': t('projects.api.invalid_data')}), 400
    try:
        xlsx_bytes = build_excel_bytes(payload)
        pdf_bytes = build_pdf_bytes(payload)
        proj_name = _safe_filename((payload.get('project') or {}).get('name', 'project'))
        stamp = datetime.now().strftime('%Y%m%d')

        zip_buf = BytesIO()
        with zipfile.ZipFile(zip_buf, 'w', zipfile.ZIP_DEFLATED) as zf:
            zf.writestr(f'{proj_name}_{stamp}.xlsx', xlsx_bytes)
            zf.writestr(f'{proj_name}_{stamp}.pdf', pdf_bytes)
        zip_buf.seek(0)

        return send_file(
            zip_buf,
            mimetype='application/zip',
            as_attachment=True,
            download_name=f'{proj_name}_{stamp}_export.zip',
        )
    except Exception as exc:
        return jsonify({'error': str(exc)}), 500


# =============================================================================
# Standalone Projects Database Backup & Restore
# =============================================================================

_REQUIRED_PROJECTS_TABLES = {
    'projects',
    'tasks',
    'resource_types',
    'calendar_exceptions',
    'task_links',
}


def _snapshot_sqlite(src_path: str, dst_path: str) -> None:
    """Create a consistent SQLite snapshot using the online backup API."""
    src_conn = sqlite3.connect(src_path)
    try:
        dst_conn = sqlite3.connect(dst_path)
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
    finally:
        src_conn.close()


@projects_bp.route('/api/backup', methods=['GET'])
def api_backup_projects_db():
    """Download a consistent standalone backup of projects.db only."""
    try:
        init_projects_db()
        db_path = get_db_path()
        stamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        with tempfile.TemporaryDirectory() as tmpdir:
            snap_path = os.path.join(tmpdir, 'projects_snapshot.db')
            _snapshot_sqlite(db_path, snap_path)
            with open(snap_path, 'rb') as fh:
                data = fh.read()
        return send_file(
            BytesIO(data),
            mimetype='application/x-sqlite3',
            as_attachment=True,
            download_name=f'PersonalProjects_backup_{stamp}.db',
        )
    except Exception as exc:
        return jsonify({'error': str(exc)}), 500


@projects_bp.route('/api/restore', methods=['POST'])
def api_restore_projects_db():
    """Validate and restore projects.db from an uploaded .db backup."""
    uploaded = request.files.get('backup_file')
    if not uploaded or not uploaded.filename:
        return jsonify({'error': t('projects.backup.no_file')}), 400

    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = os.path.join(tmpdir, 'uploaded_projects.db')
            uploaded.save(tmp_path)

            # 1. Verify SQLite3 file header
            with open(tmp_path, 'rb') as fh:
                header = fh.read(16)
            if header != b'SQLite format 3\x00':
                return jsonify({'error': t('projects.backup.invalid_db')}), 400

            # 2. Verify SQLite integrity & required Personal Projects tables
            try:
                chk_conn = sqlite3.connect(tmp_path)
                try:
                    integrity = chk_conn.execute('PRAGMA integrity_check').fetchone()
                    if not integrity or str(integrity[0]).lower() != 'ok':
                        return jsonify({'error': t('projects.backup.invalid_db')}), 400
                    rows = chk_conn.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    ).fetchall()
                    tables = {r[0] for r in rows}
                finally:
                    chk_conn.close()
            except sqlite3.DatabaseError:
                return jsonify({'error': t('projects.backup.invalid_db')}), 400

            if not _REQUIRED_PROJECTS_TABLES.issubset(tables):
                return jsonify({'error': t('projects.backup.invalid_db')}), 400

            # 3. Auto-backup current projects.db before overwriting
            db_path = get_db_path()
            os.makedirs(os.path.dirname(db_path), exist_ok=True)
            backup_dir = os.path.join(config.DATA_DIR, 'backups')
            os.makedirs(backup_dir, exist_ok=True)
            stamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            auto_backup_name = f'projects_auto_before_restore_{stamp}.db'
            auto_backup_path = os.path.join(backup_dir, auto_backup_name)
            if os.path.exists(db_path):
                try:
                    _snapshot_sqlite(db_path, auto_backup_path)
                except sqlite3.DatabaseError:
                    shutil.copy2(db_path, auto_backup_path)
            else:
                auto_backup_name = '(none)'

            # 4. Overwrite projects.db and remove any stale WAL/SHM files
            for suffix in ('-wal', '-shm'):
                sidecar = db_path + suffix
                if os.path.exists(sidecar):
                    try:
                        os.remove(sidecar)
                    except OSError:
                        pass
            shutil.copy2(tmp_path, db_path)

        # 5. Ensure newer schema migrations (e.g. nre_costs, new columns) exist
        init_projects_db()

        msg = t('projects.backup.restore_success').replace('{file}', auto_backup_name)
        return jsonify({'success': True, 'message': msg})
    except Exception as exc:
        return jsonify({'error': str(exc)}), 500
