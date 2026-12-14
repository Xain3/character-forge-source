"""Request-time dependencies that the application or isolated tests supply."""
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy.orm import Session, sessionmaker

from ..db import Record


@dataclass(frozen=True)
class EditDependencies:
    session_factory: sessionmaker[Session]
    data_dir: Path
    mark_edited: Callable[[Session, str], None]


@dataclass(frozen=True)
class GalleryDependencies(EditDependencies):
    scoped_folders: Callable[[Session, str, str | None], list[Record]]
    folder_by_id: Callable[[Session, str, str | None, str], Record]
    folder_name_available: Callable[..., None]
    delete_gallery_assets: Callable[..., None]
    cleanup_deleted_folder_assets: Callable[[], None]
