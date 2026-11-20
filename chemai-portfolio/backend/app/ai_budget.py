"""OCR, Embedding, generation and assistance share one project ceiling."""

from sqlalchemy import func, select

from app.assistance_models import AssistanceRun
from app.generation_models import GenerationRun
from app.material_models import MaterialOCRRun
from app.retrieval_models import KnowledgeQuery


def allocated(db):
    ocr = db.scalar(
        select(func.coalesce(func.sum(MaterialOCRRun.max_cost_micro), 0)).where(
            MaterialOCRRun.approved_at.is_not(None)
        )
    )
    query = db.scalar(
        select(func.coalesce(func.sum(KnowledgeQuery.max_cost_micro), 0)).where(
            KnowledgeQuery.approved_at.is_not(None)
        )
    )
    generation = db.scalar(
        select(func.coalesce(func.sum(GenerationRun.max_cost_micro), 0)).where(
            GenerationRun.approved_at.is_not(None)
        )
    )
    assistance = db.scalar(
        select(func.coalesce(func.sum(AssistanceRun.max_cost_micro), 0)).where(
            AssistanceRun.approved_at.is_not(None)
        )
    )
    return ocr + query + generation + assistance
