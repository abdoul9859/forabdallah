from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import desc
from typing import List, Optional
from datetime import datetime
from pydantic import BaseModel
import json

from ..database import get_db, FormDraft, User
from ..auth import get_current_user

router = APIRouter(prefix="/api/form-drafts", tags=["form-drafts"])


class FormDraftCreate(BaseModel):
    form_type: str
    draft_name: str
    form_data: dict


class FormDraftUpdate(BaseModel):
    draft_name: Optional[str] = None
    form_data: Optional[dict] = None


class FormDraftResponse(BaseModel):
    draft_id: int
    user_id: int
    form_type: str
    draft_name: str
    form_data: dict
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


@router.post("/", response_model=FormDraftResponse, status_code=status.HTTP_201_CREATED)
async def create_draft(
    draft: FormDraftCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Créer un nouveau brouillon de formulaire"""
    try:
        # Convertir le dictionnaire en JSON
        form_data_json = json.dumps(draft.form_data, ensure_ascii=False)
        
        new_draft = FormDraft(
            user_id=current_user.user_id,
            form_type=draft.form_type,
            draft_name=draft.draft_name,
            form_data=form_data_json
        )
        
        db.add(new_draft)
        db.commit()
        db.refresh(new_draft)
        
        # Convertir le JSON en dictionnaire pour la réponse
        response_data = {
            "draft_id": new_draft.draft_id,
            "user_id": new_draft.user_id,
            "form_type": new_draft.form_type,
            "draft_name": new_draft.draft_name,
            "form_data": json.loads(new_draft.form_data),
            "created_at": new_draft.created_at,
            "updated_at": new_draft.updated_at
        }
        
        return response_data
    except Exception as e:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Erreur lors de la création du brouillon: {str(e)}"
        )


@router.get("/", response_model=List[FormDraftResponse])
async def list_drafts(
    form_type: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Lister les brouillons de l'utilisateur connecté"""
    try:
        query = db.query(FormDraft).filter(FormDraft.user_id == current_user.user_id)
        
        if form_type:
            query = query.filter(FormDraft.form_type == form_type)
        
        drafts = query.order_by(desc(FormDraft.updated_at)).all()
        
        # Convertir les JSON en dictionnaires
        response_data = []
        for draft in drafts:
            response_data.append({
                "draft_id": draft.draft_id,
                "user_id": draft.user_id,
                "form_type": draft.form_type,
                "draft_name": draft.draft_name,
                "form_data": json.loads(draft.form_data),
                "created_at": draft.created_at,
                "updated_at": draft.updated_at
            })
        
        return response_data
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Erreur lors de la récupération des brouillons: {str(e)}"
        )


@router.get("/{draft_id}", response_model=FormDraftResponse)
async def get_draft(
    draft_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Récupérer un brouillon spécifique"""
    draft = db.query(FormDraft).filter(
        FormDraft.draft_id == draft_id,
        FormDraft.user_id == current_user.user_id
    ).first()
    
    if not draft:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Brouillon non trouvé"
        )
    
    return {
        "draft_id": draft.draft_id,
        "user_id": draft.user_id,
        "form_type": draft.form_type,
        "draft_name": draft.draft_name,
        "form_data": json.loads(draft.form_data),
        "created_at": draft.created_at,
        "updated_at": draft.updated_at
    }


@router.put("/{draft_id}", response_model=FormDraftResponse)
async def update_draft(
    draft_id: int,
    draft_update: FormDraftUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Mettre à jour un brouillon existant"""
    draft = db.query(FormDraft).filter(
        FormDraft.draft_id == draft_id,
        FormDraft.user_id == current_user.user_id
    ).first()
    
    if not draft:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Brouillon non trouvé"
        )
    
    try:
        if draft_update.draft_name is not None:
            draft.draft_name = draft_update.draft_name
        
        if draft_update.form_data is not None:
            draft.form_data = json.dumps(draft_update.form_data, ensure_ascii=False)
        
        draft.updated_at = datetime.now()
        
        db.commit()
        db.refresh(draft)
        
        return {
            "draft_id": draft.draft_id,
            "user_id": draft.user_id,
            "form_type": draft.form_type,
            "draft_name": draft.draft_name,
            "form_data": json.loads(draft.form_data),
            "created_at": draft.created_at,
            "updated_at": draft.updated_at
        }
    except Exception as e:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Erreur lors de la mise à jour du brouillon: {str(e)}"
        )


@router.delete("/{draft_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_draft(
    draft_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Supprimer un brouillon"""
    draft = db.query(FormDraft).filter(
        FormDraft.draft_id == draft_id,
        FormDraft.user_id == current_user.user_id
    ).first()
    
    if not draft:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Brouillon non trouvé"
        )
    
    try:
        db.delete(draft)
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Erreur lors de la suppression du brouillon: {str(e)}"
        )
