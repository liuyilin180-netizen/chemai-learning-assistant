"""Explicit, local-only worker. Never enables or automatically resumes cloud calls."""

import argparse
import time

from sqlalchemy import select

from app.config import Settings
from app.database import make_engine, session_factory
from app.material_models import MaterialJob
from app.material_processing import approved_cache, recover_jobs, run_job


def main():
    parser = argparse.ArgumentParser(
        description="本地资料worker：领取持久任务；不构造云服务客户端"
    )
    parser.add_argument("--job")
    parser.add_argument("--recover-only", action="store_true")
    args = parser.parse_args()
    settings = Settings()
    engine = make_engine(settings.database_url)
    sessions = session_factory(engine)
    clock = lambda: int(time.time())
    try:
        recover_jobs(sessions, clock)
        if not args.recover_only:
            with sessions() as db:
                query = select(MaterialJob.id).where(
                    MaterialJob.state == "queued", MaterialJob.kind != "cloud_ocr"
                )
                if args.job:
                    query = query.where(MaterialJob.id == args.job)
                ids = list(db.scalars(query.order_by(MaterialJob.created_at).limit(20)))
            cache = approved_cache(settings.state_dir)
            for identifier in ids:
                run_job(settings, sessions, identifier, clock, cache)
        print("本地任务处理/恢复已结束；未启用云调用。")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
