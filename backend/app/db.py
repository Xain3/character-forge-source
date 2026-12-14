import json
import os
from pathlib import Path
from datetime import datetime, timezone
from uuid import uuid4
from dotenv import load_dotenv
from sqlalchemy import create_engine, String, JSON, DateTime, event, func, literal_column
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / '.env.local')
DATA = Path(os.getenv('DATA_DIR', str(ROOT / 'data'))).resolve()
DATA.mkdir(parents=True, exist_ok=True)
(DATA / 'assets').mkdir(exist_ok=True)
engine = create_engine(f'sqlite:///{DATA}/studio.db', connect_args={'check_same_thread': False, 'timeout': 30})
@event.listens_for(engine, 'connect')
def configure(conn, _):
    conn.execute('PRAGMA journal_mode=WAL')
    conn.execute('PRAGMA foreign_keys=ON')
Session = sessionmaker(engine, expire_on_commit=False)
class Base(DeclarativeBase): pass
class Record(Base):
    __tablename__ = 'records'
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: uuid4().hex)
    kind: Mapped[str] = mapped_column(String, index=True)
    project_id: Mapped[str | None] = mapped_column(String, index=True, nullable=True)
    body: Mapped[dict] = mapped_column(JSON, default=dict)
    created: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(timezone.utc))

def serialize(row):
    return {'id': row.id, 'created': row.created.isoformat(), **row.body}

def records(s, kind, project=None):
    q = s.query(Record).filter_by(kind=kind)
    if project is not None: q = q.filter_by(project_id=project)
    return q.order_by(Record.created).all()


def pending_runs(s):
    # Keep the JSON path literal so SQLite can use the expression index.
    status = func.json_extract(Record.body, literal_column("'$.status'"))
    return s.query(Record).filter(
        Record.kind == 'run', status.in_(('queued', 'waiting', 'blocked'))
    ).order_by(Record.created)


def run_states(s, project_id):
    """Read mutable run state without materializing saved provider inputs."""
    rows = s.query(Record.id, func.json_remove(Record.body, '$.snapshot')).filter_by(
        kind='run', project_id=project_id
    ).order_by(Record.created)
    return {key: json.loads(body) for key, body in rows}
