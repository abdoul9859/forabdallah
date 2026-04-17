from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func, desc
from typing import Optional
from datetime import datetime
import time
import random

from app.database import (
    get_db, Arrival, ArrivalItem, Product, ProductVariant,
    ProductVariantAttribute, StockMovement, Supplier
)
from app.schemas import (
    ArrivalCreate, ArrivalUpdate, ArrivalResponse,
    ArrivalItemCreate, ArrivalItemUpdate, ArrivalItemResponse,
    ArrivalReceiveWithVariants,
)
from app.auth import get_current_user

router = APIRouter(prefix="/api/arrivals", tags=["arrivals"])

# Palette de couleurs auto-assignees aux arrivages
ARRIVAL_COLOR_PALETTE = [
    "#4E79A7", "#F28E2B", "#E15759", "#76B7B2", "#59A14F",
    "#EDC948", "#B07AA1", "#FF9DA7", "#9C755F", "#BAB0AC",
    "#86BCB6", "#8CD17D", "#B6992D", "#499894", "#D37295",
]


def _generate_reference(db: Session) -> str:
    """Generate next arrival reference like ARR-2026-0001"""
    year = datetime.now().year
    prefix = f"ARR-{year}-"
    last = (
        db.query(Arrival)
        .filter(Arrival.reference.like(f"{prefix}%"))
        .order_by(desc(Arrival.arrival_id))
        .first()
    )
    if last and last.reference:
        try:
            num = int(last.reference.replace(prefix, "")) + 1
        except ValueError:
            num = 1
    else:
        num = 1
    return f"{prefix}{num:04d}"


def _compute_totals(arrival: Arrival) -> dict:
    """Compute summary totals for an arrival"""
    total_cost = 0
    total_expected = 0
    total_received = 0
    for item in (arrival.items or []):
        total_cost += float(item.unit_purchase_price or 0) * (item.quantity_received or 0)
        total_expected += item.quantity_expected or 0
        total_received += item.quantity_received or 0
    return {
        "total_cost": total_cost,
        "total_expected": total_expected,
        "total_received": total_received,
    }


def _arrival_to_response(arrival: Arrival) -> dict:
    """Convert an Arrival ORM object to response dict"""
    totals = _compute_totals(arrival)
    items = []
    for item in (arrival.items or []):
        items.append({
            "arrival_item_id": item.arrival_item_id,
            "arrival_id": item.arrival_id,
            "product_id": item.product_id,
            "product_name": item.product.name if item.product else None,
            "has_unique_serial": item.product.has_unique_serial if item.product else False,
            "product_category": item.product.category if item.product else None,
            "quantity_expected": item.quantity_expected,
            "quantity_received": item.quantity_received,
            "unit_purchase_price": item.unit_purchase_price,
            "notes": item.notes,
        })
    return {
        "arrival_id": arrival.arrival_id,
        "reference": arrival.reference,
        "supplier_id": arrival.supplier_id,
        "supplier_name": arrival.supplier.name if arrival.supplier else None,
        "arrival_date": arrival.arrival_date,
        "status": arrival.status,
        "notes": arrival.notes,
        "color": arrival.color,
        "total_cost": totals["total_cost"],
        "created_by": arrival.created_by,
        "created_at": arrival.created_at,
        "items": items,
        "items_count": len(items),
        "total_expected": totals["total_expected"],
        "total_received": totals["total_received"],
    }


# ===================== CRUD Arrivages =====================

@router.get("/")
async def list_arrivals(
    status: Optional[str] = None,
    supplier_id: Optional[int] = None,
    search: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    query = db.query(Arrival).options(
        joinedload(Arrival.items).joinedload(ArrivalItem.product),
        joinedload(Arrival.supplier),
    )

    if status:
        query = query.filter(Arrival.status == status)
    if supplier_id:
        query = query.filter(Arrival.supplier_id == supplier_id)
    if search:
        query = query.filter(Arrival.reference.ilike(f"%{search}%"))
    if start_date:
        try:
            sd = datetime.fromisoformat(start_date)
            query = query.filter(Arrival.arrival_date >= sd)
        except ValueError:
            pass
    if end_date:
        try:
            ed = datetime.fromisoformat(end_date)
            query = query.filter(Arrival.arrival_date <= ed)
        except ValueError:
            pass

    total = query.count()
    arrivals = (
        query.order_by(desc(Arrival.created_at))
        .offset((page - 1) * per_page)
        .limit(per_page)
        .all()
    )

    # Deduplicate (joinedload can cause duplicates)
    seen = set()
    unique = []
    for a in arrivals:
        if a.arrival_id not in seen:
            seen.add(a.arrival_id)
            unique.append(a)

    return {
        "arrivals": [_arrival_to_response(a) for a in unique],
        "total": total,
        "page": page,
        "per_page": per_page,
    }


@router.get("/color-palette")
async def get_color_palette(current_user=Depends(get_current_user)):
    """Retourne la palette de couleurs disponibles pour les arrivages"""
    return {"colors": ARRIVAL_COLOR_PALETTE}


@router.get("/stats")
async def arrival_stats(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    total = db.query(func.count(Arrival.arrival_id)).scalar() or 0
    pending = db.query(func.count(Arrival.arrival_id)).filter(Arrival.status == "pending").scalar() or 0
    received = db.query(func.count(Arrival.arrival_id)).filter(Arrival.status == "received").scalar() or 0
    partial = db.query(func.count(Arrival.arrival_id)).filter(Arrival.status == "partial").scalar() or 0

    return {
        "total": total,
        "pending": pending,
        "received": received,
        "partial": partial,
    }


@router.get("/{arrival_id}")
async def get_arrival(
    arrival_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    arrival = (
        db.query(Arrival)
        .options(
            joinedload(Arrival.items).joinedload(ArrivalItem.product),
            joinedload(Arrival.supplier),
        )
        .filter(Arrival.arrival_id == arrival_id)
        .first()
    )
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")
    return _arrival_to_response(arrival)


@router.post("/")
async def create_arrival(
    data: ArrivalCreate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    reference = data.reference or _generate_reference(db)

    # Check unique reference
    existing = db.query(Arrival).filter(Arrival.reference == reference).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"La référence '{reference}' existe déjà")

    if data.supplier_id:
        supplier = db.query(Supplier).filter(Supplier.supplier_id == data.supplier_id).first()
        if not supplier:
            raise HTTPException(status_code=404, detail="Fournisseur non trouvé")

    # Auto-assign color from palette if not provided
    if data.color:
        color = data.color
    else:
        count = db.query(func.count(Arrival.arrival_id)).scalar() or 0
        color = ARRIVAL_COLOR_PALETTE[count % len(ARRIVAL_COLOR_PALETTE)]

    arrival = Arrival(
        reference=reference,
        supplier_id=data.supplier_id,
        arrival_date=data.arrival_date,
        status=data.status,
        notes=data.notes,
        color=color,
        created_by=current_user.user_id,
    )
    db.add(arrival)
    db.flush()

    for item_data in data.items:
        product = db.query(Product).filter(Product.product_id == item_data.product_id).first()
        if not product:
            raise HTTPException(status_code=404, detail=f"Produit ID {item_data.product_id} non trouvé")
        item = ArrivalItem(
            arrival_id=arrival.arrival_id,
            product_id=item_data.product_id,
            quantity_expected=item_data.quantity_expected,
            quantity_received=item_data.quantity_received,
            unit_purchase_price=item_data.unit_purchase_price,
            notes=item_data.notes,
        )
        db.add(item)

    db.commit()
    db.refresh(arrival)

    # Reload with relations
    arrival = (
        db.query(Arrival)
        .options(
            joinedload(Arrival.items).joinedload(ArrivalItem.product),
            joinedload(Arrival.supplier),
        )
        .filter(Arrival.arrival_id == arrival.arrival_id)
        .first()
    )
    return _arrival_to_response(arrival)


@router.put("/{arrival_id}")
async def update_arrival(
    arrival_id: int,
    data: ArrivalUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    arrival = db.query(Arrival).filter(Arrival.arrival_id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")

    if data.reference is not None and data.reference != arrival.reference:
        existing = db.query(Arrival).filter(Arrival.reference == data.reference, Arrival.arrival_id != arrival_id).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"La référence '{data.reference}' existe déjà")
        arrival.reference = data.reference
    if data.supplier_id is not None:
        arrival.supplier_id = data.supplier_id
    if data.arrival_date is not None:
        arrival.arrival_date = data.arrival_date
    if data.status is not None:
        arrival.status = data.status
    if data.notes is not None:
        arrival.notes = data.notes
    if data.color is not None:
        arrival.color = data.color

    db.commit()
    db.refresh(arrival)

    arrival = (
        db.query(Arrival)
        .options(
            joinedload(Arrival.items).joinedload(ArrivalItem.product),
            joinedload(Arrival.supplier),
        )
        .filter(Arrival.arrival_id == arrival.arrival_id)
        .first()
    )
    return _arrival_to_response(arrival)


@router.delete("/{arrival_id}")
async def delete_arrival(
    arrival_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    arrival = db.query(Arrival).filter(Arrival.arrival_id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")

    if arrival.status == "received":
        raise HTTPException(status_code=400, detail="Impossible de supprimer un arrivage déjà réceptionné")

    # Unlink variants
    db.query(ProductVariant).filter(ProductVariant.arrival_id == arrival_id).update(
        {"arrival_id": None}, synchronize_session=False
    )

    db.delete(arrival)
    db.commit()
    return {"message": "Arrivage supprimé"}


# ===================== Gestion des items d'arrivage =====================

@router.post("/{arrival_id}/items")
async def add_arrival_item(
    arrival_id: int,
    data: ArrivalItemCreate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    arrival = db.query(Arrival).filter(Arrival.arrival_id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")

    product = db.query(Product).filter(Product.product_id == data.product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Produit non trouvé")

    item = ArrivalItem(
        arrival_id=arrival_id,
        product_id=data.product_id,
        quantity_expected=data.quantity_expected,
        quantity_received=data.quantity_received,
        unit_purchase_price=data.unit_purchase_price,
        notes=data.notes,
    )
    db.add(item)
    db.commit()
    db.refresh(item)

    return {
        "arrival_item_id": item.arrival_item_id,
        "arrival_id": item.arrival_id,
        "product_id": item.product_id,
        "product_name": product.name,
        "quantity_expected": item.quantity_expected,
        "quantity_received": item.quantity_received,
        "unit_purchase_price": item.unit_purchase_price,
        "notes": item.notes,
    }


@router.put("/{arrival_id}/items/{item_id}")
async def update_arrival_item(
    arrival_id: int,
    item_id: int,
    data: ArrivalItemUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    item = (
        db.query(ArrivalItem)
        .filter(ArrivalItem.arrival_item_id == item_id, ArrivalItem.arrival_id == arrival_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Ligne d'arrivage non trouvée")

    if data.product_id is not None:
        item.product_id = data.product_id
    if data.quantity_expected is not None:
        item.quantity_expected = data.quantity_expected
    if data.quantity_received is not None:
        item.quantity_received = data.quantity_received
    if data.unit_purchase_price is not None:
        item.unit_purchase_price = data.unit_purchase_price
    if data.notes is not None:
        item.notes = data.notes

    db.commit()
    db.refresh(item)

    product = db.query(Product).filter(Product.product_id == item.product_id).first()
    return {
        "arrival_item_id": item.arrival_item_id,
        "arrival_id": item.arrival_id,
        "product_id": item.product_id,
        "product_name": product.name if product else None,
        "quantity_expected": item.quantity_expected,
        "quantity_received": item.quantity_received,
        "unit_purchase_price": item.unit_purchase_price,
        "notes": item.notes,
    }


@router.delete("/{arrival_id}/items/{item_id}")
async def delete_arrival_item(
    arrival_id: int,
    item_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    item = (
        db.query(ArrivalItem)
        .filter(ArrivalItem.arrival_item_id == item_id, ArrivalItem.arrival_id == arrival_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Ligne d'arrivage non trouvée")

    db.delete(item)
    db.commit()
    return {"message": "Ligne supprimée"}


# ===================== Réception d'arrivage =====================

@router.post("/{arrival_id}/receive")
async def receive_arrival(
    arrival_id: int,
    items: list[ArrivalItemUpdate] = [],
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """
    Réceptionner un arrivage :
    - Met à jour les quantités reçues
    - Crée les mouvements de stock IN
    - Met à jour le stock des produits
    - Met à jour le statut de l'arrivage
    """
    arrival = (
        db.query(Arrival)
        .options(joinedload(Arrival.items))
        .filter(Arrival.arrival_id == arrival_id)
        .first()
    )
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")

    if arrival.status == "cancelled":
        raise HTTPException(status_code=400, detail="Arrivage annulé, impossible de réceptionner")

    # Update received quantities if provided
    if items:
        items_by_id = {}
        for upd in items:
            # Match by product_id
            if upd.product_id is not None:
                items_by_id[upd.product_id] = upd

        for arrival_item in arrival.items:
            upd = items_by_id.get(arrival_item.product_id)
            if upd and upd.quantity_received is not None:
                arrival_item.quantity_received = upd.quantity_received
            if upd and upd.unit_purchase_price is not None:
                arrival_item.unit_purchase_price = upd.unit_purchase_price

    # Create stock movements and update product quantities
    total_cost = 0
    all_received = True
    any_received = False

    for arrival_item in arrival.items:
        qty = arrival_item.quantity_received or 0
        if qty <= 0:
            if (arrival_item.quantity_expected or 0) > 0:
                all_received = False
            continue

        any_received = True
        if qty < (arrival_item.quantity_expected or 0):
            all_received = False

        # Update product stock
        product = db.query(Product).filter(Product.product_id == arrival_item.product_id).first()
        if product:
            product.quantity = (product.quantity or 0) + qty
            if arrival_item.unit_purchase_price:
                product.purchase_price = arrival_item.unit_purchase_price

        # Create stock movement
        movement = StockMovement(
            product_id=arrival_item.product_id,
            quantity=qty,
            movement_type="IN",
            reference_type="ARRIVAL",
            reference_id=arrival.arrival_id,
            unit_price=arrival_item.unit_purchase_price or 0,
            notes=f"Arrivage {arrival.reference}",
        )
        db.add(movement)

        total_cost += float(arrival_item.unit_purchase_price or 0) * qty

    # Update arrival status
    if all_received and any_received:
        arrival.status = "received"
    elif any_received:
        arrival.status = "partial"

    arrival.total_cost = total_cost

    db.commit()

    # Reload
    arrival = (
        db.query(Arrival)
        .options(
            joinedload(Arrival.items).joinedload(ArrivalItem.product),
            joinedload(Arrival.supplier),
        )
        .filter(Arrival.arrival_id == arrival_id)
        .first()
    )
    return _arrival_to_response(arrival)


# ===================== Lien arrivage <-> variantes =====================

@router.post("/{arrival_id}/link-variants")
async def link_variants_to_arrival(
    arrival_id: int,
    variant_ids: list[int],
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Lier des variantes existantes à un arrivage"""
    arrival = db.query(Arrival).filter(Arrival.arrival_id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")

    updated = 0
    for vid in variant_ids:
        variant = db.query(ProductVariant).filter(ProductVariant.variant_id == vid).first()
        if variant:
            variant.arrival_id = arrival_id
            updated += 1

    db.commit()
    return {"message": f"{updated} variante(s) liée(s) à l'arrivage {arrival.reference}"}


@router.get("/{arrival_id}/variants")
async def get_arrival_variants(
    arrival_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Récupérer les variantes liées à un arrivage"""
    arrival = db.query(Arrival).filter(Arrival.arrival_id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")

    variants = (
        db.query(ProductVariant)
        .options(joinedload(ProductVariant.product))
        .filter(ProductVariant.arrival_id == arrival_id)
        .all()
    )

    return [
        {
            "variant_id": v.variant_id,
            "product_id": v.product_id,
            "product_name": v.product.name if v.product else None,
            "imei_serial": v.imei_serial,
            "barcode": v.barcode,
            "condition": v.condition,
            "is_sold": v.is_sold,
        }
        for v in variants
    ]


# ===================== Reception avec variantes =====================

def _generate_barcode() -> str:
    """Generate a unique 13-digit barcode (same pattern as frontend)"""
    ts = str(int(time.time() * 1000))
    rnd = str(random.randint(0, 9999)).zfill(4)
    return (ts + rnd)[-13:]


@router.post("/{arrival_id}/receive-with-variants")
async def receive_arrival_with_variants(
    arrival_id: int,
    data: ArrivalReceiveWithVariants,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """
    Receptionner un arrivage avec creation automatique de variantes.
    Pour chaque item :
    - Cree les ProductVariant lies a l'arrivage
    - Cree les ProductVariantAttribute
    - Met a jour Product.quantity
    - Cree les StockMovement (IN/ARRIVAL)
    - Met a jour ArrivalItem.quantity_received (additif)
    - Determine le statut de l'arrivage
    """
    arrival = (
        db.query(Arrival)
        .options(joinedload(Arrival.items).joinedload(ArrivalItem.product))
        .filter(Arrival.arrival_id == arrival_id)
        .first()
    )
    if not arrival:
        raise HTTPException(status_code=404, detail="Arrivage non trouvé")

    if arrival.status == "cancelled":
        raise HTTPException(status_code=400, detail="Arrivage annulé, impossible de réceptionner")

    if arrival.status == "received":
        raise HTTPException(status_code=400, detail="Arrivage déjà entièrement réceptionné")

    # --- 1. Collect & validate all IMEIs across all items ---
    all_imeis = []
    for item_data in data.items:
        cleaned = [imei.strip() for imei in item_data.imeis if imei.strip()]
        if not cleaned:
            continue
        all_imeis.extend(cleaned)

    # Check for duplicates within the payload
    seen_imeis = set()
    duplicate_imeis = []
    for imei in all_imeis:
        if imei in seen_imeis:
            duplicate_imeis.append(imei)
        seen_imeis.add(imei)

    if duplicate_imeis:
        raise HTTPException(
            status_code=400,
            detail=f"IMEI en double dans la saisie : {', '.join(duplicate_imeis[:10])}"
        )

    # Check global uniqueness against existing variants
    if all_imeis:
        existing = (
            db.query(ProductVariant.imei_serial)
            .filter(ProductVariant.imei_serial.in_(all_imeis))
            .all()
        )
        existing_set = {e[0] for e in existing}
        if existing_set:
            raise HTTPException(
                status_code=400,
                detail=f"IMEI déjà existants en base : {', '.join(list(existing_set)[:10])}"
            )

    # --- 2. Process variant-based items ---
    total_cost = 0
    items_map = {item.arrival_item_id: item for item in arrival.items}

    for item_data in data.items:
        arrival_item = items_map.get(item_data.arrival_item_id)
        if not arrival_item:
            raise HTTPException(
                status_code=404,
                detail=f"Ligne d'arrivage {item_data.arrival_item_id} non trouvée"
            )

        product = db.query(Product).filter(Product.product_id == arrival_item.product_id).first()
        if not product:
            continue

        cleaned_imeis = [imei.strip() for imei in item_data.imeis if imei.strip()]
        if not cleaned_imeis:
            continue

        # Determine condition: use item_data.condition, or fallback to product.condition
        variant_condition = item_data.condition or product.condition

        # Determine unit purchase price
        unit_price = item_data.unit_purchase_price or arrival_item.unit_purchase_price or 0

        # Create variants
        for imei in cleaned_imeis:
            barcode = _generate_barcode() if item_data.barcode_mode == "auto" else None

            variant = ProductVariant(
                product_id=product.product_id,
                imei_serial=imei,
                barcode=barcode,
                condition=variant_condition,
                is_sold=False,
                arrival_id=arrival_id,
            )
            db.add(variant)
            db.flush()  # Get variant_id for attributes

            # Create attributes
            for attr in item_data.attributes:
                db_attr = ProductVariantAttribute(
                    variant_id=variant.variant_id,
                    attribute_name=attr.attribute_name,
                    attribute_value=attr.attribute_value,
                )
                db.add(db_attr)

        qty = len(cleaned_imeis)

        # Update product stock
        product.quantity = (product.quantity or 0) + qty
        if unit_price:
            product.purchase_price = unit_price

        # Ensure product is marked as having unique serial
        if not product.has_unique_serial:
            product.has_unique_serial = True

        # Create stock movement
        movement = StockMovement(
            product_id=product.product_id,
            quantity=qty,
            movement_type="IN",
            reference_type="ARRIVAL",
            reference_id=arrival.arrival_id,
            unit_price=unit_price,
            notes=f"Arrivage {arrival.reference} ({qty} variantes)",
        )
        db.add(movement)

        # Update arrival item quantity (additive for partial reception)
        arrival_item.quantity_received = (arrival_item.quantity_received or 0) + qty
        if unit_price:
            arrival_item.unit_purchase_price = unit_price

        total_cost += float(unit_price) * qty

    # --- 3. Process simple items (no variants, just quantities) ---
    if data.simple_items:
        simple_items_by_pid = {}
        for upd in data.simple_items:
            if upd.product_id is not None:
                simple_items_by_pid[upd.product_id] = upd

        for arrival_item in arrival.items:
            upd = simple_items_by_pid.get(arrival_item.product_id)
            if not upd or not upd.quantity_received:
                continue

            qty = upd.quantity_received
            price = upd.unit_purchase_price or arrival_item.unit_purchase_price or 0

            product = db.query(Product).filter(Product.product_id == arrival_item.product_id).first()
            if product:
                product.quantity = (product.quantity or 0) + qty
                if price:
                    product.purchase_price = price

            movement = StockMovement(
                product_id=arrival_item.product_id,
                quantity=qty,
                movement_type="IN",
                reference_type="ARRIVAL",
                reference_id=arrival.arrival_id,
                unit_price=price,
                notes=f"Arrivage {arrival.reference}",
            )
            db.add(movement)

            arrival_item.quantity_received = (arrival_item.quantity_received or 0) + qty
            if price:
                arrival_item.unit_purchase_price = price

            total_cost += float(price) * qty

    # --- 4. Determine arrival status ---
    all_received = True
    any_received = False

    for arrival_item in arrival.items:
        qty_received = arrival_item.quantity_received or 0
        qty_expected = arrival_item.quantity_expected or 0
        if qty_received > 0:
            any_received = True
        if qty_received < qty_expected:
            all_received = False

    if all_received and any_received:
        arrival.status = "received"
    elif any_received:
        arrival.status = "partial"

    # Recompute total cost from all items
    arrival.total_cost = sum(
        float(item.unit_purchase_price or 0) * (item.quantity_received or 0)
        for item in arrival.items
    )

    db.commit()

    # Reload
    arrival = (
        db.query(Arrival)
        .options(
            joinedload(Arrival.items).joinedload(ArrivalItem.product),
            joinedload(Arrival.supplier),
        )
        .filter(Arrival.arrival_id == arrival_id)
        .first()
    )
    return _arrival_to_response(arrival)


