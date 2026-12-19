"""drop duplicate unique constraint on urls.short_code

The initial migration created short_code with both an inline UNIQUE constraint
(urls_short_code_key) and a unique index (ix_urls_short_code). Every insert maintained
both identical indexes. Keep the named index, which is what the model declares.

Revision ID: b7c8d9e0f1a2
Revises: a1b2c3d4e5f6
Create Date: 2026-12-19 12:00:00.000000

"""

from typing import Sequence, Union

from alembic import op


revision: str = 'b7c8d9e0f1a2'
down_revision: Union[str, Sequence[str], None] = 'a1b2c3d4e5f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE urls DROP CONSTRAINT IF EXISTS urls_short_code_key")
    # Make sure the index we keep exists (it always does on databases made by the initial migration).
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS ix_urls_short_code ON urls (short_code)")


def downgrade() -> None:
    op.execute("ALTER TABLE urls ADD CONSTRAINT urls_short_code_key UNIQUE (short_code)")
