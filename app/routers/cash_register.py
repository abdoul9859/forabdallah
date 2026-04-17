"""
Router pour la gestion de la caisse (fermeture de caisse)
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import func
from datetime import datetime, date
from typing import Optional, List
from pydantic import BaseModel
import logging

from ..database import get_db, User
from ..database import InvoicePayment, BankTransaction, DailyPurchase
from ..auth import get_current_user

router = APIRouter(prefix="/api/cash-register", tags=["cash-register"])


class CashClosureCreate(BaseModel):
    date: str
    counted_cash: float
    counted_mobile: float
    counted_card: float
    counted_check: float
    counted_total: float
    theoretical_total: float
    difference: float
    note: Optional[str] = None


class CashClosureResponse(BaseModel):
    closure_id: int
    date: str
    counted_total: float
    theoretical_total: float
    difference: float
    created_at: datetime
    
    class Config:
        from_attributes = True


@router.get("/stats")
async def get_cash_stats(
    target_date: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user)
):
    """
    Récupère les statistiques de caisse pour une date donnée
    """
    try:
        if target_date:
            try:
                cash_date = datetime.strptime(target_date, "%Y-%m-%d").date()
            except ValueError:
                cash_date = date.today()
        else:
            cash_date = date.today()
        
        # Paiements reçus ce jour
        payments_received = db.query(InvoicePayment).filter(
            func.date(InvoicePayment.payment_date) == cash_date
        ).all()
        
        # Entrées bancaires
        bank_entries = db.query(BankTransaction).filter(
            func.date(BankTransaction.date) == cash_date,
            BankTransaction.type == "entry"
        ).all()
        
        # Sorties bancaires
        bank_exits = db.query(BankTransaction).filter(
            func.date(BankTransaction.date) == cash_date,
            BankTransaction.type == "exit"
        ).all()
        
        # Achats quotidiens
        daily_purchases = db.query(DailyPurchase).filter(
            (DailyPurchase.date == cash_date) | (func.date(DailyPurchase.created_at) == cash_date)
        ).all()
        
        # Calculs
        total_payments = sum(float(p.amount or 0) for p in payments_received)
        total_bank_entries = sum(float(t.amount or 0) for t in bank_entries)
        total_bank_exits = sum(float(t.amount or 0) for t in bank_exits)
        total_purchases = sum(float(p.amount or 0) for p in daily_purchases)

        # Soustraire les dépenses du total théorique
        theoretical_total = total_payments + total_bank_entries - total_bank_exits - total_purchases
        
        # Répartition par méthode de paiement
        payment_methods = {}
        for p in payments_received:
            method = p.payment_method or 'Espèces'
            payment_methods[method] = payment_methods.get(method, 0) + float(p.amount or 0)
        
        return {
            "date": cash_date.isoformat(),
            "theoretical": {
                "payments_received": total_payments,
                "bank_entries": total_bank_entries,
                "bank_exits": total_bank_exits,
                "daily_purchases": total_purchases,
                "total": theoretical_total
            },
            "payment_methods": payment_methods,
            "transactions": [
                {
                    "id": p.payment_id,
                    "amount": float(p.amount or 0),
                    "method": p.payment_method or 'Espèces',
                    "time": p.payment_date.strftime("%H:%M") if p.payment_date else "",
                    "reference": p.invoice_id
                }
                for p in payments_received
            ]
        }
        
    except Exception as e:
        logging.error(f"Erreur stats caisse: {e}")
        raise HTTPException(status_code=500, detail="Erreur lors du chargement des statistiques")


@router.post("/closure", response_model=CashClosureResponse)
async def create_cash_closure(
    data: CashClosureCreate,
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user)
):
    """
    Enregistre une fermeture de caisse
    """
    try:
        from ..database import CashClosure
        
        closure = CashClosure(
            date=datetime.strptime(data.date, "%Y-%m-%d").date(),
            user_id=current_user.get("user_id") if isinstance(current_user, dict) else current_user.user_id,
            counted_cash=data.counted_cash,
            counted_mobile=data.counted_mobile,
            counted_card=data.counted_card,
            counted_check=data.counted_check,
            counted_total=data.counted_total,
            theoretical_total=data.theoretical_total,
            difference=data.difference,
            note=data.note
        )
        
        db.add(closure)
        db.commit()
        db.refresh(closure)
        
        return {
            "closure_id": closure.closure_id,
            "date": closure.date.isoformat(),
            "counted_total": float(closure.counted_total),
            "theoretical_total": float(closure.theoretical_total),
            "difference": float(closure.difference),
            "created_at": closure.created_at
        }
        
    except Exception as e:
        db.rollback()
        logging.error(f"Erreur fermeture caisse: {e}")
        raise HTTPException(status_code=500, detail="Erreur lors de l'enregistrement")


@router.get("/closures")
async def list_closures(
    limit: int = 30,
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user)
):
    """
    Liste les dernières fermetures de caisse
    """
    try:
        from ..database import CashClosure
        from sqlalchemy.orm import joinedload
        
        closures = db.query(CashClosure).options(
            joinedload(CashClosure.user)
        ).order_by(
            CashClosure.created_at.desc()
        ).limit(limit).all()
        
        return [
            {
                "closure_id": c.closure_id,
                "date": c.date.isoformat(),
                "user_name": c.user.full_name if c.user else "Inconnu",
                "counted_total": float(c.counted_total),
                "theoretical_total": float(c.theoretical_total),
                "difference": float(c.difference),
                "note": c.note,
                "created_at": c.created_at.isoformat()
            }
            for c in closures
        ]
        
    except Exception as e:
        logging.error(f"Erreur liste fermetures: {e}")
        raise HTTPException(status_code=500, detail="Erreur lors du chargement")


@router.get("/closures/{closure_id}")
async def get_closure(
    closure_id: int,
    db: Session = Depends(get_db),
    current_user = Depends(get_current_user)
):
    """
    Récupère le détail d'une fermeture de caisse
    """
    try:
        from ..database import CashClosure
        from sqlalchemy.orm import joinedload
        
        closure = db.query(CashClosure).options(
            joinedload(CashClosure.user)
        ).filter(CashClosure.closure_id == closure_id).first()
        
        if not closure:
            raise HTTPException(status_code=404, detail="Fermeture non trouvée")
        
        return {
            "closure_id": closure.closure_id,
            "date": closure.date.isoformat(),
            "user_name": closure.user.full_name if closure.user else "Inconnu",
            "counted_cash": float(closure.counted_cash),
            "counted_mobile": float(closure.counted_mobile),
            "counted_card": float(closure.counted_card),
            "counted_check": float(closure.counted_check),
            "counted_total": float(closure.counted_total),
            "theoretical_total": float(closure.theoretical_total),
            "difference": float(closure.difference),
            "note": closure.note,
            "created_at": closure.created_at.isoformat()
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"Erreur détail fermeture: {e}")
        raise HTTPException(status_code=500, detail="Erreur lors du chargement")
