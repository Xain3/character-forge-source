"""Build project export archives and label their images."""
import io
import re
import zipfile
from datetime import timezone
from pathlib import Path
from urllib.parse import quote

from fastapi import HTTPException

from .. import linked_persistence
from ..db import Record, records
from ..image_export import ImageExportBusy, ImageExportError, export_image
from ..service import get

def safe(name): return re.sub(r'[^\w .-]','_',name)[:100] or 'asset'


def export_asset_run_id(asset: Record | None, runs: dict, assets_by_id: dict[str, Record]) -> str | None:
    seen = set()
    while asset and asset.id not in seen:
        seen.add(asset.id)
        run_id = asset.body.get('run_id')
        if run_id in runs: return run_id
        asset = assets_by_id.get(asset.body.get('source_id'))
    return None


def export_asset_card_id(asset: Record | None, runs: dict[str, str], assets_by_id: dict[str, Record]) -> str | None:
    return runs.get(export_asset_run_id(asset, runs, assets_by_id))


def project_export_labels(cards, assets, runs, previews, cleared):
    runs_by_id = {run.id: run for run in runs}
    series_by_card, series, versions, counts, latest = {}, {}, {}, {}, {}
    assets_by_id = {asset.id: asset for asset in assets}
    exportable_runs = {export_asset_run_id(asset, runs_by_id, assets_by_id) for asset in assets if asset.body.get('role') in ('output', 'finished')}
    for run in runs:
        card_id = run.body['card_id']
        groups = series_by_card.setdefault(card_id, {})
        key = run.body.get('series_id') or 'original'
        if key not in groups: groups[key] = len(groups) + 1
        series[run.id] = groups[key]
    for asset in assets:
        run = runs_by_id.get(asset.body.get('run_id'))
        if not run: continue
        card_id = run.body['card_id']
        if asset.body.get('role') in ('output', 'archived', 'deleted') and run.id not in versions:
            key = (card_id, run.body.get('series_id') or 'original')
            counts[key] = counts.get(key, 0) + 1
            versions[run.id] = counts[key]
        if asset.body.get('role') in ('output', 'archived', 'deleted') and run.id in exportable_runs: latest[card_id] = run.id
    shown = {}
    for card in cards:
        recent = [run for run in reversed(runs) if run.body['card_id'] == card.id]
        available = {asset_id for run in recent for asset_id in run.body.get('outputs', [])}
        hidden = set(cleared.get(card.id, []))
        main = previews.get(card.id)
        if main in available:
            shown[card.id] = main
            continue
        if not recent: continue
        source = recent[0].body.get('source_asset_id')
        if source and not recent[0].body.get('outputs', []) and source in available and source not in hidden:
            shown[card.id] = source
            continue
        active = [run for run in recent if run.body.get('series_id') == recent[0].body.get('series_id')]
        active_outputs = {asset_id for run in active for asset_id in run.body.get('outputs', [])}
        newest = next((asset for asset in reversed(assets) if asset.body.get('role') == 'output' and asset.id in active_outputs and asset.id not in hidden), None)
        if newest:
            run = runs_by_id.get(newest.body.get('run_id'))
            if run in active:
                shown[card.id] = next((asset_id for asset_id in run.body.get('outputs', []) if asset_id not in hidden), None)
        else:
            shown[card.id] = next((asset_id for run in active for asset_id in run.body.get('outputs', []) if asset_id not in hidden), None)
    labels = {}
    for asset in assets:
        run_id = export_asset_run_id(asset, runs_by_id, assets_by_id)
        if run_id not in versions: continue
        run = runs_by_id[run_id]
        card_id = run.body['card_id']
        label = f"-S{series[run.id]}-v{versions[run.id]}"
        if latest.get(card_id) == run.id: label += '-latest'
        if shown.get(card_id) == asset.id: label += '-shown'
        labels[asset.id] = label
    return labels


def export_labels_for_project(s, project_id, cards, assets, runs):
    previews = {row.body['card_id']: row.body['asset_id'] for row in records(s, 'card_preview', project_id)}
    cleared = {row.body['card_id']: row.body['output_ids'] for row in records(s, 'cleared_preview', project_id)}
    return project_export_labels(cards, assets, runs, previews, cleared)


def project_export_disposition(name: str, card_count: int, clock) -> str:
    character = safe(name).strip(' .') or 'character'
    timestamp = clock.now(timezone.utc).strftime('%Y-%m-%d_%H-%M-%SZ')
    label = 'card' if card_count == 1 else 'cards'
    filename = f'{character}_{timestamp}_{card_count}-{label}.zip'
    return f"attachment; filename*=UTF-8''{quote(filename, safe='')}"


def project_export_cards(s, project):
    if linked_persistence._state(project) is None:
        return records(s, 'card', project.id)
    from types import SimpleNamespace
    try:
        projected, _ = linked_persistence.project_cards(s, project.id, linked_persistence.read(s, project.id))
        return [SimpleNamespace(id=card_id, body=body) for card_id, body in projected.resolved.cards.items()]
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def export(session_factory, data_dir, clock, id: str):
    with session_factory() as s:
        p=get(s,id,'project'); buf=io.BytesIO()
        assets = records(s, 'asset', id)
        assets_by_id = {asset.id: asset for asset in assets}
        run_records = records(s, 'run', id)
        runs = {run.id: run.body['card_id'] for run in run_records}
        labels = export_labels_for_project(s, id, project_export_cards(s, p), assets, run_records)
        exported_cards = set()
        with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
            for a in assets:
                if a.body['role'] not in ['output','finished']: continue
                z.write(data_dir/'assets'/a.body['path'], f"{safe(p.body['name'])}/{a.body['role']}/{safe(a.body['name'])}-{a.id[:8]}{labels.get(a.id, '')}{Path(a.body['path']).suffix}")
                card_id = export_asset_card_id(a, runs, assets_by_id)
                if card_id: exported_cards.add(card_id)
        buf.seek(0)
        disposition = project_export_disposition(p.body['name'], len(exported_cards), clock)
    return buf, disposition


def export_with_options(session_factory, data_dir, clock, id: str, body):
    with session_factory() as s:
        p = get(s, id, 'project')
        cards = project_export_cards(s, p)
        card_ids = {card.id for card in cards}
        excluded_card_ids = set(body.excluded_card_ids)
        if not excluded_card_ids <= card_ids:
            raise ValueError('Excluded cards must belong to this character.')
        option_card_ids = set(body.card_options)
        if not option_card_ids <= card_ids or option_card_ids | excluded_card_ids != card_ids:
            raise ValueError('Export settings must be provided for every included card in this character.')
        run_records = records(s, 'run', id)
        runs = {run.id: run.body['card_id'] for run in run_records}
        assets = records(s, 'asset', id)
        assets_by_id = {asset.id: asset for asset in assets}
        labels = export_labels_for_project(s, id, cards, assets, run_records)
        included_asset_ids = set(body.included_asset_ids) if body.included_asset_ids is not None else None
        selectable_ids = {asset.id for asset in assets if asset.body.get('role') in ('output', 'finished') and export_asset_card_id(asset, runs, assets_by_id) in card_ids}
        if included_asset_ids is not None and not included_asset_ids <= selectable_ids:
            unavailable = sorted(included_asset_ids - selectable_ids)[0]
            raise ValueError(f'Selected image {safe(unavailable)} is unavailable or does not belong to a card in this character.')

        exported_cards = set()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
            for asset in assets:
                role = asset.body.get('role')
                if role not in ['output', 'finished']: continue
                card_id = export_asset_card_id(asset, runs, assets_by_id)
                if card_id in excluded_card_ids: continue
                if card_id not in card_ids and not body.include_unassigned: continue
                if card_id in card_ids and included_asset_ids is not None and asset.id not in included_asset_ids: continue
                path = data_dir / 'assets' / asset.body['path']
                options = body.card_options.get(card_id)
                archive_dir = f"{safe(p.body['name'])}/{role}"
                try:
                    if options:
                        with path.open('rb') as source:
                            result = export_image(source, options)
                        stem = safe(Path(asset.body.get('name', 'asset').replace('\\', '/')).stem).strip(' .') or 'asset'
                        filename = f'{stem}-{asset.id[:8]}{labels.get(asset.id, "")}-export-{result.width}x{result.height}.{result.extension}'
                        z.writestr(f'{archive_dir}/{filename}', result.data)
                    else:
                        z.write(path, f"{archive_dir}/{safe(asset.body['name'])}-{asset.id[:8]}{labels.get(asset.id, '')}{Path(path).suffix}")
                except FileNotFoundError:
                    raise HTTPException(404, f"Could not export {safe(asset.body.get('name', 'asset'))} ({asset.id}): image file not found.")
                except ImageExportBusy as exc:
                    raise HTTPException(503, f"Could not export {safe(asset.body.get('name', 'asset'))} ({asset.id}): {exc}")
                except ImageExportError as exc:
                    raise HTTPException(400, f"Could not export {safe(asset.body.get('name', 'asset'))} ({asset.id}): {exc}")
                except OSError:
                    raise HTTPException(400, f"Could not read {safe(asset.body.get('name', 'asset'))} ({asset.id}).")
                if card_id: exported_cards.add(card_id)
        buf.seek(0)
        disposition = project_export_disposition(p.body['name'], len(exported_cards), clock)
    return buf, disposition


