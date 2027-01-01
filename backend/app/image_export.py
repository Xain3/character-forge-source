"""Read-only, bounded image exports; animated inputs export their first frame only."""

import io
from dataclasses import dataclass
from threading import BoundedSemaphore
from typing import BinaryIO, Literal

from PIL import Image, ImageCms, ImageOps
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

MAX_BYTES = 64 * 1024 * 1024
MAX_PIXELS = 40_000_000
MAX_DIMENSION = 8192
_conversion_slot = BoundedSemaphore(1)


class ExportSettings(BaseModel):
    model_config = ConfigDict(extra='forbid')

    format: Literal['original', 'png', 'jpeg', 'webp'] = 'original'
    max_width: int | None = Field(default=None, strict=True, ge=1, le=MAX_DIMENSION)
    max_height: int | None = Field(default=None, strict=True, ge=1, le=MAX_DIMENSION)
    quality: int = Field(default=90, strict=True, ge=1, le=100)
    lossless: StrictBool = False
    background: str = Field(default='#ffffff', pattern=r'^#[0-9a-fA-F]{6}$')

    @field_validator('max_width', 'max_height', mode='before')
    @classmethod
    def blank_bound(cls, value):
        return None if isinstance(value, str) and not value.strip() else value


class ImageExportError(ValueError):
    pass


class ImageExportBusy(Exception):
    pass


@dataclass(frozen=True)
class ExportResult:
    data: bytes
    width: int
    height: int
    extension: str
    media_type: str


class _BoundedOutput(io.BytesIO):
    def write(self, data):
        if self.tell() + len(data) > MAX_BYTES:
            raise ImageExportError('Export exceeds the 64 MiB output limit. Choose smaller dimensions.')
        return super().write(data)


def _rgb_image(image):
    icc = image.info.get('icc_profile')
    if image.mode == 'CMYK':
        if icc:
            try:
                target = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB'))
                converted = ImageCms.profileToProfile(
                    image, ImageCms.ImageCmsProfile(io.BytesIO(icc)), target, outputMode='RGB',
                )
                return converted, target.tobytes()
            except Exception:
                pass
        return image.convert('RGB'), None
    # Gray/Lab profiles do not describe the RGB pixels produced below.
    if image.mode not in ('RGB', 'RGBA', 'P', 'PA'):
        icc = None
    alpha = 'A' in image.getbands() or 'transparency' in image.info
    return image.convert('RGBA' if alpha else 'RGB'), icc


def export_image(source: BinaryIO, options: ExportSettings) -> ExportResult:
    """Always reencode a bounded source without mutating it or Pillow's global limits."""
    if not _conversion_slot.acquire(blocking=False):
        raise ImageExportBusy('Image export is busy. Please try again shortly.')
    try:
        data = source.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ImageExportError('Source exceeds the 64 MiB input limit.')
        with Image.open(io.BytesIO(data)) as original:
            width, height = original.size
            if max(width, height) > MAX_DIMENSION:
                raise ImageExportError('Source exceeds the 8192 pixel dimension limit.')
            # The worker stores outputs as single-frame RGBA PNGs. These can use
            # the full 8192² bounds without allocating extra conversion copies.
            worker_format = (
                original.format == 'PNG' and original.mode == 'RGBA' and not original.is_animated
            )
            if width * height > MAX_PIXELS and not worker_format:
                raise ImageExportError('Source exceeds the 40 million pixel conversion limit.')
            format_name = options.format.upper()
            if format_name == 'ORIGINAL':
                format_name = original.format
                if format_name not in ('PNG', 'JPEG', 'WEBP'):
                    raise ImageExportError('Original format is unsupported. Choose PNG, JPEG, or WebP.')
            original.seek(0)
            original.load()
            ImageOps.exif_transpose(original, in_place=True)
            if worker_format:
                image, icc = original, original.info.get('icc_profile')
            else:
                image, icc = _rgb_image(original)
                original.close()
            image.thumbnail(
                (options.max_width or image.width, options.max_height or image.height),
                Image.Resampling.LANCZOS,
            )
            if format_name == 'JPEG' and image.mode == 'RGBA':
                flattened = Image.new('RGB', image.size, options.background)
                flattened.paste(image, mask=image.getchannel('A'))
                image.close()
                image = flattened
            # A fresh image also discards cached EXIF and encoder-specific metadata.
            clean = Image.new(image.mode, image.size)
            clean.paste(image)
            image.close()
            clean.info.clear()
            arguments = {'icc_profile': icc} if icc else {}
            if format_name == 'JPEG':
                arguments['quality'] = options.quality
            elif format_name == 'WEBP':
                arguments.update(lossless=options.lossless)
                if not options.lossless:
                    arguments['quality'] = options.quality
            with _BoundedOutput() as output:
                clean.save(output, format=format_name, **arguments)
                encoded = output.getvalue()
            extension, media_type = {
                'PNG': ('png', 'image/png'),
                'JPEG': ('jpg', 'image/jpeg'),
                'WEBP': ('webp', 'image/webp'),
            }[format_name]
            return ExportResult(encoded, clean.width, clean.height, extension, media_type)
    except ImageExportError:
        raise
    except Exception:
        raise ImageExportError('Unable to export this image. Choose a valid image or different export settings.') from None
    finally:
        _conversion_slot.release()
