from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.config import settings


def _apply_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA busy_timeout=5000")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


def configure_sqlite_pragmas(db_engine: Engine) -> None:
    """Attach SQLite WAL, busy_timeout, and foreign_keys PRAGMA hooks."""
    if db_engine.dialect.name != "sqlite":
        return
    if not event.contains(db_engine, "connect", _apply_sqlite_pragmas):
        event.listen(db_engine, "connect", _apply_sqlite_pragmas)


_connect_args = (
    {"check_same_thread": False}  # required for SQLite with FastAPI
    if settings.database_url.startswith("sqlite")
    else {}
)

engine = create_engine(settings.database_url, connect_args=_connect_args)
configure_sqlite_pragmas(engine)

SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
