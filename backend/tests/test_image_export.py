import io
import os
import tempfile
from copy import deepcopy
from urllib.parse import unquote

os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-export-test-')

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageCms, PngImagePlugin
from pydantic import ValidationError

from app import image_export
from app.db import Base, DATA, Record, Session, engine
from app.image_export import ExportSettings, ImageExportBusy, ImageExportError, export_image
from app.main import app


def image_bytes(format='PNG', mode='RGBA', size=(120, 80), color=(200, 40, 60, 128), **kwargs):
    output = io.BytesIO()
    Image.new(mode, size, color).save(output, format=format, **kwargs)
    return output.getvalue()


def convert(data=None, **options):
    return export_image(io.BytesIO(data if data is not None else image_bytes()), ExportSettings(**options))


def decoded(result):
    image = Image.open(io.BytesIO(result.data))
    image.load()
    return image


@pytest.mark.parametrize('format,extension,mime', [
    ('png', 'png', 'image/png'), ('jpeg', 'jpg', 'image/jpeg'), ('webp', 'webp', 'image/webp'),
])
def test_output_formats(format, extension, mime):
    result = convert(format=format)
    assert (result.extension, result.media_type) == (extension, mime)
    assert decoded(result).format == format.upper()
    assert (result.width, result.height) == (120, 80)


@pytest.mark.parametrize('bounds,size', [
    ({}, (120, 80)),
    ({'max_width': None, 'max_height': None}, (120, 80)),
    ({'max_width': '', 'max_height': '  '}, (120, 80)),
    ({'max_width': 60}, (60, 40)),
    ({'max_height': 20}, (30, 20)),
    ({'max_width': 60, 'max_height': 20}, (30, 20)),
    ({'max_width': 500, 'max_height': 500}, (120, 80)),
])
def test_aspect_fit_without_crop_or_upscale(bounds, size):
    assert decoded(convert(**bounds)).size == size


def test_exif_orientation_precedes_fit():
    exif = Image.Exif()
    exif[274] = 6
    result = convert(image_bytes('JPEG', 'RGB', color='red', exif=exif), max_width=20)
    image = decoded(result)
    assert image.size == (20, 30)
    assert not image.getexif()


@pytest.mark.parametrize('format', ['png', 'jpeg', 'webp'])
def test_preserves_icc_but_strips_private_metadata(format):
    icc = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
    exif = Image.Exif()
    exif[315] = 'Private artist'
    exif[37510] = b'Private comment'
    text = PngImagePlugin.PngInfo()
    text.add_text('Comment', 'Private comment')
    text.add_text('XML:com.adobe.xmp', '<private>Private location</private>')
    source = image_bytes(exif=exif, pnginfo=text, icc_profile=icc)
    result = convert(source, format=format)
    image = decoded(result)
    assert image.info.get('icc_profile') == icc
    assert not image.getexif()
    assert not (set(image.info) & {'exif', 'xmp', 'XML:com.adobe.xmp', 'comment', 'Comment'})
    assert b'Private' not in result.data


def test_strips_jpeg_exif_xmp_and_comment():
    exif = Image.Exif()
    exif[315] = 'Private artist'
    source = image_bytes('JPEG', 'RGB', color='red', exif=exif,
                         xmp=b'<private>Private location</private>', comment=b'Private comment')
    result = convert(source, format='original')
    image = decoded(result)
    assert image.format == 'JPEG'
    assert not image.getexif()
    assert 'comment' not in image.info and 'xmp' not in image.info
    assert b'Private' not in result.data
    assert source != result.data


@pytest.mark.parametrize('format', ['PNG', 'JPEG', 'WEBP'])
def test_original_detects_content_not_filename_and_reencodes(format):
    kwargs = {'mode': 'RGB', 'color': 'red'} if format == 'JPEG' else {}
    source = image_bytes(format, **kwargs)
    result = convert(source, format='original', max_width=60)
    assert decoded(result).format == format
    assert decoded(result).size == (60, 40)
    assert source != result.data


@pytest.mark.parametrize('format', ['png', 'webp'])
def test_alpha_preserved(format):
    image = decoded(convert(format=format, lossless=True))
    assert image.mode == 'RGBA'
    assert image.getpixel((0, 0))[3] == 128


@pytest.mark.parametrize('background,expected', [
    ('#ffffff', (255, 255, 255)), ('#12a4e7', (18, 164, 231)),
])
def test_jpeg_flattens_alpha(background, expected):
    image = decoded(convert(image_bytes(color=(255, 0, 0, 0)), format='jpeg',
                            background=background, quality=100))
    assert image.mode == 'RGB'
    assert all(abs(a - b) <= 2 for a, b in zip(image.getpixel((0, 0)), expected))


def test_palette_transparency_preserved_and_jpeg_flattened():
    source = Image.new('P', (20, 10), 0)
    source.putpalette([255, 0, 0] + [0] * 765)
    output = io.BytesIO()
    source.save(output, format='PNG', transparency=0)
    assert decoded(convert(output.getvalue())).getpixel((0, 0))[3] == 0
    assert decoded(convert(output.getvalue(), format='jpeg')).getpixel((0, 0)) == (255, 255, 255)


def test_animated_source_first_frame_only():
    output = io.BytesIO()
    Image.new('RGB', (20, 10), 'red').save(
        output, format='GIF', save_all=True, append_images=[Image.new('RGB', (20, 10), 'blue')],
    )
    result = decoded(convert(output.getvalue(), format='webp', lossless=True))
    assert getattr(result, 'n_frames', 1) == 1
    assert result.convert('RGB').getpixel((0, 0)) == (255, 0, 0)


def test_cmyk_invalid_icc_is_not_attached_to_rgb():
    source = image_bytes('JPEG', 'CMYK', color=(0, 255, 255, 0), icc_profile=b'invalid CMYK profile')
    image = decoded(convert(source))
    assert image.mode == 'RGB'
    assert 'icc_profile' not in image.info


def test_gray_icc_is_not_attached_to_rgb():
    source = image_bytes('PNG', 'L', color=120, icc_profile=b'gray profile')
    image = decoded(convert(source))
    assert image.mode == 'RGB'
    assert 'icc_profile' not in image.info


def test_cmyk_profile_conversion_embeds_srgb(monkeypatch):
    source = image_bytes('JPEG', 'CMYK', color=(0, 255, 255, 0), icc_profile=b'CMYK profile')
    real_profile = ImageCms.ImageCmsProfile
    srgb = real_profile(ImageCms.createProfile('sRGB'))
    calls = []

    def profile(value):
        return srgb if isinstance(value, io.BytesIO) else real_profile(value)

    def transform(image, source_profile, target_profile, outputMode):
        calls.append((image.mode, outputMode))
        return image.convert(outputMode)

    monkeypatch.setattr(ImageCms, 'ImageCmsProfile', profile)
    monkeypatch.setattr(ImageCms, 'profileToProfile', transform)
    image = decoded(convert(source))
    assert calls == [('CMYK', 'RGB')]
    assert image.info['icc_profile'] == srgb.tobytes()


@pytest.mark.parametrize('settings', [
    {'max_width': 0}, {'max_width': -1}, {'max_width': 8193}, {'max_height': 8193},
    {'max_width': 1.5}, {'max_height': True}, {'max_width': '20'}, {'quality': 0},
    {'quality': 101}, {'quality': True}, {'quality': 90.0}, {'quality': '90'},
    {'quality': None}, {'format': 'gif'}, {'format': None}, {'lossless': 'true'},
    {'background': '#fff'}, {'background': '#ggffff'}, {'background': 'white'},
    {'background': '#ffffff\n'}, {'background': None}, {'unexpected': 1},
])
def test_strict_settings(settings):
    with pytest.raises(ValidationError):
        ExportSettings(**settings)


@pytest.mark.parametrize('source', [b'not an image', b'', b'\x89PNG\r\n\x1a\n'])
def test_corrupt_source_has_safe_error(source):
    with pytest.raises(ImageExportError, match='Unable to export'):
        convert(source)


def test_unsupported_original_has_actionable_error():
    source = image_bytes('BMP', 'RGB', color='red')
    with pytest.raises(ImageExportError, match='Choose PNG, JPEG, or WebP'):
        convert(source, format='original')
    assert decoded(convert(source, format='png')).format == 'PNG'


def test_dimension_and_pixel_limits_checked_before_decode(monkeypatch):
    source = image_bytes('JPEG', 'RGB', color='red')
    load = Image.Image.load
    calls = []
    monkeypatch.setattr(Image.Image, 'load', lambda self: calls.append(self))
    monkeypatch.setattr(image_export, 'MAX_PIXELS', 1)
    with pytest.raises(ImageExportError, match='pixel'):
        convert(source)
    assert not calls
    monkeypatch.setattr(image_export, 'MAX_PIXELS', 40_000_000)
    monkeypatch.setattr(image_export, 'MAX_DIMENSION', 100)
    with pytest.raises(ImageExportError, match='dimension'):
        convert(source)
    assert not calls
    monkeypatch.setattr(Image.Image, 'load', load)


def test_worker_png_above_conversion_limit(monkeypatch):
    # Exercise the 8K path without allocating a full-size canvas in CI.
    monkeypatch.setattr(image_export, 'MAX_PIXELS', 100)
    metadata = PngImagePlugin.PngInfo()
    metadata.add_text('Comment', 'private')
    source = image_bytes(pnginfo=metadata)
    original = decoded(convert(source))
    assert original.size == (120, 80)
    assert original.getpixel((0, 0)) == (200, 40, 60, 128)
    assert 'Comment' not in original.info
    resized = decoded(convert(source, format='jpeg', max_width=60))
    assert (resized.format, resized.size) == ('JPEG', (60, 40))
    with pytest.raises(ImageExportError, match='dimension'):
        convert(image_bytes(size=(8193, 1)))


def test_input_limit_and_bounded_output(monkeypatch):
    source = image_bytes()
    monkeypatch.setattr(image_export, 'MAX_BYTES', 10)
    with pytest.raises(ImageExportError, match='input limit'):
        convert(source)
    output = image_export._BoundedOutput()
    output.write(b'1234567890')
    with pytest.raises(ImageExportError, match='output limit'):
        output.write(b'1')
    assert output.getvalue() == b'1234567890'


def test_output_limit_is_a_safe_conversion_error_and_releases_slot(monkeypatch):
    source = image_bytes()
    original_save = Image.Image.save

    def oversized_save(image, output, **kwargs):
        output.write(b'x' * (image_export.MAX_BYTES + 1))

    with monkeypatch.context() as patch:
        patch.setattr(image_export, 'MAX_BYTES', len(source) + 10)
        patch.setattr(Image.Image, 'save', oversized_save)
        with pytest.raises(ImageExportError, match='output limit'):
            convert(source)
    assert Image.Image.save is original_save
    assert decoded(convert(source)).size == (120, 80)


@pytest.mark.parametrize('format,lossless,expected', [
    ('png', True, {}), ('jpeg', True, {'quality': 77}),
    ('webp', True, {'lossless': True}), ('webp', False, {'lossless': False, 'quality': 77}),
])
def test_encoder_receives_only_relevant_options(monkeypatch, format, lossless, expected):
    source = image_bytes()
    original_save = Image.Image.save
    calls = []

    def save(image, output, **kwargs):
        calls.append(kwargs.copy())
        return original_save(image, output, **kwargs)

    monkeypatch.setattr(Image.Image, 'save', save)
    limit = Image.MAX_IMAGE_PIXELS
    convert(source, format=format, quality=77, lossless=lossless)
    assert calls == [{'format': format.upper(), **expected}]
    assert Image.MAX_IMAGE_PIXELS == limit


def test_encoder_failure_and_busy_release_slot(monkeypatch):
    source = image_bytes()
    with monkeypatch.context() as patch:
        def fail(*args, **kwargs):
            raise OSError('/private/path: encoder failed')
        patch.setattr(Image.Image, 'save', fail)
        with pytest.raises(ImageExportError, match='Unable to export') as error:
            convert(source)
        assert '/private' not in str(error.value)
    assert decoded(convert(source)).size == (120, 80)
    assert image_export._conversion_slot.acquire(blocking=False)
    try:
        with pytest.raises(ImageExportBusy):
            convert(source)
    finally:
        image_export._conversion_slot.release()
    assert decoded(convert(source)).size == (120, 80)


@pytest.fixture
def client():
    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql('DROP TABLE IF EXISTS alembic_version')
    with TestClient(app) as client:
        yield client


def stored_asset(client, data=None, name='源 image.png', role='output'):
    project = client.post('/api/projects', json={'name': 'Export test'}).json()['id']
    path = DATA / 'assets' / 'export-source.png'
    path.write_bytes(data if data is not None else image_bytes())
    with Session.begin() as session:
        asset = Record(kind='asset', project_id=project, body={
            'path': path.name, 'name': name, 'role': role,
        })
        session.add(asset)
        session.flush()
        return asset.id, path


def database_snapshot():
    with Session() as session:
        return deepcopy([(row.id, row.kind, row.project_id, row.body, row.created)
                         for row in session.query(Record).order_by(Record.id)])


def test_endpoint_download_is_read_only_unicode_attachment(client):
    aid, path = stored_asset(client)
    original = path.read_bytes()
    before = database_snapshot()
    raw_before = client.get(f'/api/assets/{aid}/file?download=true')
    response = client.post(f'/api/assets/{aid}/export', json={'format': 'jpeg', 'max_width': 60})
    assert response.status_code == 200
    assert response.headers['content-type'] == 'image/jpeg'
    assert response.headers['cache-control'] == 'no-store'
    assert unquote(response.headers['content-disposition']) == "attachment; filename*=UTF-8''源 image-export-60x40.jpg"
    assert Image.open(io.BytesIO(response.content)).size == (60, 40)
    assert path.read_bytes() == original
    assert database_snapshot() == before
    raw_after = client.get(f'/api/assets/{aid}/file?download=true')
    assert raw_before.content == raw_after.content == original
    assert dict(raw_before.headers) == dict(raw_after.headers)


@pytest.mark.parametrize('format,mime', [('png', 'image/png'), ('webp', 'image/webp'), ('original', 'image/png')])
def test_endpoint_format_and_default(client, format, mime):
    aid, _ = stored_asset(client)
    response = client.post(f'/api/assets/{aid}/export', json={'format': format})
    assert response.status_code == 200
    assert response.headers['content-type'] == mime
    assert client.post(f'/api/assets/{aid}/export', json={}).headers['content-type'] == 'image/png'


@pytest.mark.parametrize('body', [{'max_height': False}, {'quality': 2.2}, {'extra': True}, [],
                                {'max_width': 8193}, {'background': '#bad'}, {'format': 'tiff'}])
def test_endpoint_invalid_settings_are_400(client, body):
    aid, _ = stored_asset(client)
    response = client.post(f'/api/assets/{aid}/export', json=body)
    assert response.status_code == 400
    assert 'Invalid export settings' in response.json()['detail']


def test_missing_deleted_file_missing_and_trashed(client):
    assert client.post('/api/assets/missing/export', json={}).status_code == 404
    aid, path = stored_asset(client, role='deleted')
    assert client.post(f'/api/assets/{aid}/export', json={}).status_code == 404
    with Session.begin() as session:
        asset = session.get(Record, aid)
        asset.body = {**asset.body, 'role': 'output'}
    path.unlink()
    response = client.post(f'/api/assets/{aid}/export', json={})
    assert response.status_code == 404
    assert str(DATA) not in response.text
    path.write_bytes(image_bytes())
    with Session.begin() as session:
        asset = session.get(Record, aid)
        project = session.get(Record, asset.project_id)
        project.body = {**project.body, 'trashed_at': '2026-01-01'}
    assert client.post(f'/api/assets/{aid}/export', json={}).status_code == 404


def test_endpoint_source_and_resource_errors(client, monkeypatch):
    aid, path = stored_asset(client, data=b'broken')
    assert client.post(f'/api/assets/{aid}/export', json={}).status_code == 400
    path.write_bytes(image_bytes('GIF', 'RGB', color='red'))
    response = client.post(f'/api/assets/{aid}/export', json={'format': 'original'})
    assert response.status_code == 400 and 'Choose PNG' in response.json()['detail']
    monkeypatch.setattr(image_export, 'MAX_BYTES', 10)
    response = client.post(f'/api/assets/{aid}/export', json={})
    assert response.status_code == 400 and 'input limit' in response.json()['detail']
    monkeypatch.setattr(image_export, 'MAX_BYTES', 64 * 1024 * 1024)
    monkeypatch.setattr(image_export, 'MAX_PIXELS', 1)
    response = client.post(f'/api/assets/{aid}/export', json={})
    assert response.status_code == 400 and 'pixel' in response.json()['detail']


def test_endpoint_encoder_failure_and_busy(client, monkeypatch):
    aid, _ = stored_asset(client)
    before = database_snapshot()
    with monkeypatch.context() as patch:
        patch.setattr(Image.Image, 'save', lambda *args, **kwargs: (_ for _ in ()).throw(OSError('/secret/path')))
        response = client.post(f'/api/assets/{aid}/export', json={})
        assert response.status_code == 400
        assert '/secret' not in response.text
    image_export._conversion_slot.acquire()
    try:
        response = client.post(f'/api/assets/{aid}/export', json={})
        assert response.status_code == 503
        assert 'busy' in response.json()['detail']
    finally:
        image_export._conversion_slot.release()
    assert client.post(f'/api/assets/{aid}/export', json={}).status_code == 200
    assert database_snapshot() == before


def test_filename_sanitized(client):
    aid, _ = stored_asset(client, name='../bad\\source"\r\n.png')
    response = client.post(f'/api/assets/{aid}/export', json={})
    assert response.status_code == 200
    assert unquote(response.headers['content-disposition']) == "attachment; filename*=UTF-8''source___-export-120x80.png"
