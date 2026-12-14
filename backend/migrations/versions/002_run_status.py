"""Index the worker's queue lookup without indexing generation snapshots."""
from alembic import op

revision = '002'
down_revision = '001'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("CREATE INDEX ix_records_kind_status ON records (kind, json_extract(body, '$.status'))")


def downgrade():
    op.drop_index('ix_records_kind_status', table_name='records')
