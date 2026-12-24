"""Personal Projects Blueprint — routes and JSON API endpoints."""
from __future__ import annotations

from datetime import datetime
from flask import Blueprint, jsonify, redirect, render_template, request, url_for

from blueprints.projects.models import (
    copy_project,
    create_project,
    delete_project,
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
    """Deep-copy an existing project."""
    data = request.get_json(silent=True) or {}
    new_name = data.get('name')
    new_id = copy_project(project_id, new_name=new_name)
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
