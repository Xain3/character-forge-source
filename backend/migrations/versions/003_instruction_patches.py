"""Recognize shared instruction patches and optional live IDs in linked JSON."""
from alembic import op

revision = '003'
down_revision = '002'
branch_labels = None
depends_on = None


def upgrade():
    # Existing variants omit the optional list, equivalent to no live patches.
    pass


def downgrade():
    if op.get_bind().exec_driver_sql(
        "SELECT 1 FROM records WHERE kind = 'instruction_patch' "
        "OR (kind = 'project' AND json_type(body, '$.variant.instruction_patches') IS NOT NULL) LIMIT 1"
    ).first():
        raise RuntimeError('Cannot downgrade a library containing instruction patches.')
