from alembic import context
from app.config import Settings
from app.database import make_engine
from app.models import Base
import app.content_models  # Register content metadata for future schema comparisons.
import app.learning_models
import app.material_models
import app.retrieval_models
import app.generation_models
import app.assistance_models

config = context.config
url = config.attributes.get("database_url") or Settings().database_url
if context.is_offline_mode():
    context.configure(url=url, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = make_engine(url)
    with engine.connect() as connection:
        context.configure(
            connection=connection, target_metadata=Base.metadata, render_as_batch=True
        )
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()
