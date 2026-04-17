from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session
from typing import List, Optional
from datetime import datetime
import json
import os
import re
import logging
import httpx
from pydantic import BaseModel

from ..database import get_db, User, DeliveryNote, Client
from ..auth import get_current_user

EVOLUTION_API_URL = os.getenv("EVOLUTION_API_URL", "http://evolution_api:8080")
EVOLUTION_API_KEY = os.getenv("EVOLUTION_API_KEY", "")
EVOLUTION_INSTANCE = os.getenv("EVOLUTION_INSTANCE", "nitek")


class SendDeliveryNoteWhatsAppRequest(BaseModel):
    note_id: int

router = APIRouter(prefix="/api/delivery-notes", tags=["delivery_notes"])

# Données simulées pour les bons de livraison
delivery_notes_data = [
    {
        "id": 1,
        "number": "BL-2024-001",
        "client_id": 1,
        "client_name": "Amadou Ba",
        "date": "2024-01-15",
        "delivery_date": "2024-01-16",
        "status": "delivered",
        "items": [
            {"product_id": 1, "product_name": "iPhone 15", "quantity": 2, "unit_price": 750000},
            {"product_id": 2, "product_name": "Samsung Galaxy S24", "quantity": 1, "unit_price": 650000}
        ],
        "subtotal": 2150000,
        "tax_rate": 18,
        "tax_amount": 387000,
        "total": 2537000,
        "notes": "Livraison à domicile",
        "created_at": "2024-01-15T10:00:00"
    },
    {
        "id": 2,
        "number": "BL-2024-002",
        "client_id": 2,
        "client_name": "Fatou Diop",
        "date": "2024-01-18",
        "delivery_date": "2024-01-19",
        "status": "pending",
        "items": [
            {"product_id": 3, "product_name": "MacBook Air", "quantity": 1, "unit_price": 1200000}
        ],
        "subtotal": 1200000,
        "tax_rate": 18,
        "tax_amount": 216000,
        "total": 1416000,
        "notes": "Livraison en magasin",
        "created_at": "2024-01-18T14:30:00"
    }
]

@router.get("/")
async def get_delivery_notes(
    skip: int = 0,
    limit: int = 20,
    search: Optional[str] = None,
    status: Optional[str] = None,
    client_id: Optional[int] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Récupérer la liste des bons de livraison"""
    try:
        filtered_notes = delivery_notes_data.copy()
        
        # Filtrer par recherche
        if search:
            search_lower = search.lower()
            filtered_notes = [
                n for n in filtered_notes 
                if search_lower in n["number"].lower() or 
                   search_lower in n["client_name"].lower()
            ]
        
        # Filtrer par statut
        if status:
            filtered_notes = [n for n in filtered_notes if n["status"] == status]
            
        # Filtrer par client
        if client_id:
            filtered_notes = [n for n in filtered_notes if n["client_id"] == client_id]
        
        # Pagination
        total = len(filtered_notes)
        notes = filtered_notes[skip:skip + limit]
        
        return {
            "delivery_notes": notes,
            "total": total,
            "page": (skip // limit) + 1,
            "pages": (total + limit - 1) // limit
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/stats/summary")
async def get_delivery_notes_stats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Récupérer les statistiques des bons de livraison"""
    try:
        total_notes = len(delivery_notes_data)
        pending_notes = len([n for n in delivery_notes_data if n["status"] == "pending"])
        delivered_notes = len([n for n in delivery_notes_data if n["status"] == "delivered"])
        total_value = sum(n["total"] for n in delivery_notes_data)
        
        return {
            "total_notes": total_notes,
            "pending_notes": pending_notes,
            "delivered_notes": delivered_notes,
            "total_value": total_value
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/")
async def create_delivery_note(
    note_data: dict,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Créer un nouveau bon de livraison"""
    try:
        new_id = max([n["id"] for n in delivery_notes_data], default=0) + 1
        new_number = f"BL-2024-{new_id:03d}"
        
        items = note_data.get("items", [])
        subtotal = sum(item["quantity"] * item["unit_price"] for item in items)
        tax_rate = note_data.get("tax_rate", 18)
        tax_amount = subtotal * tax_rate / 100
        total = subtotal + tax_amount
        
        new_note = {
            "id": new_id,
            "number": new_number,
            "client_id": note_data.get("client_id"),
            "client_name": note_data.get("client_name"),
            "date": note_data.get("date", datetime.now().strftime("%Y-%m-%d")),
            "delivery_date": note_data.get("delivery_date"),
            "status": "pending",
            "items": items,
            "subtotal": subtotal,
            "tax_rate": tax_rate,
            "tax_amount": tax_amount,
            "total": total,
            "notes": note_data.get("notes", ""),
            "created_at": datetime.now().isoformat()
        }
        
        delivery_notes_data.append(new_note)
        return new_note
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/send-whatsapp")
async def send_delivery_note_whatsapp(
    request: Request,
    data: SendDeliveryNoteWhatsAppRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Envoyer un bon de livraison par WhatsApp via Evolution API (PDF généré depuis HTML)"""
    try:
        from app.services.pdf_generator import generate_pdf_base64

        note = db.query(DeliveryNote).filter(DeliveryNote.delivery_note_id == data.note_id).first()
        if not note:
            raise HTTPException(status_code=404, detail="Bon de livraison non trouvé")

        client_obj = db.query(Client).filter(Client.client_id == note.client_id).first()
        client_name = client_obj.name if client_obj else "Client"
        client_phone = (client_obj.phone if client_obj else None) or note.delivery_phone
        if not client_phone:
            raise HTTPException(status_code=400, detail="Aucun numéro de téléphone disponible pour ce client")

        phone_clean = re.sub(r"[^\d]", "", client_phone)
        default_country = os.getenv("DEFAULT_COUNTRY_CODE", "+221").replace("+", "")
        if not phone_clean.startswith(default_country) and len(phone_clean) <= 10:
            phone_clean = default_country + phone_clean

        evo_headers = {"apikey": EVOLUTION_API_KEY, "Content-Type": "application/json"}
        pdf_b64 = await generate_pdf_base64(f"/delivery-notes/print/{data.note_id}")

        async with httpx.AsyncClient(timeout=60.0) as http:
            text_msg = (
                f"Bonjour {client_name},\n\n"
                f"Veuillez trouver ci-joint votre bon de livraison {note.delivery_note_number}.\n\n"
                f"Merci pour votre confiance."
            )
            text_resp = await http.post(
                f"{EVOLUTION_API_URL}/message/sendText/{EVOLUTION_INSTANCE}",
                headers=evo_headers,
                json={"number": phone_clean, "text": text_msg},
            )
            text_resp.raise_for_status()

            doc_resp = await http.post(
                f"{EVOLUTION_API_URL}/message/sendMedia/{EVOLUTION_INSTANCE}",
                headers=evo_headers,
                json={
                    "number": phone_clean,
                    "mediatype": "document",
                    "mimetype": "application/pdf",
                    "media": pdf_b64,
                    "caption": f"Bon de livraison {note.delivery_note_number}",
                    "fileName": f"BL_{note.delivery_note_number}.pdf",
                },
            )
            doc_resp.raise_for_status()

        return {"success": True, "message": f"Bon de livraison envoyé par WhatsApp au {phone_clean}"}

    except HTTPException:
        raise
    except httpx.RequestError as e:
        logging.error(f"Erreur connexion Evolution API: {e}")
        raise HTTPException(status_code=503, detail="Service WhatsApp indisponible")
    except Exception as e:
        logging.error(f"Erreur envoi WhatsApp BL: {e}")
        raise HTTPException(status_code=500, detail=str(e))
