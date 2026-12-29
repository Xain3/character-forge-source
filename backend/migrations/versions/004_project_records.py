"""Support ordered per-kind reads within a character."""
from alembic import op

revision = '004'
down_revision = '003'
branch_labels = None
depends_on = None


def upgrade():
    op.create_index('ix_records_kind_project_created', 'records', ['kind', 'project_id', 'created'])


def downgrade():
    op.drop_index('ix_records_kind_project_created', table_name='records')
