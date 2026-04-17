from fastapi import APIRouter, HTTPException, Depends, Request, BackgroundTasks
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from typing import Optional
import httpx
import os
import asyncio
from app.auth import get_current_user
from app.services.debt_notifier import debt_notifier

router = APIRouter(prefix="/api/whatsapp", tags=["whatsapp"])

EVOLUTION_API_URL = os.getenv("EVOLUTION_API_URL", "http://evolution_api:8080")
EVOLUTION_API_KEY = os.getenv("EVOLUTION_API_KEY", "")
EVOLUTION_INSTANCE = os.getenv("EVOLUTION_INSTANCE", "nitek")

HEADERS = {"apikey": EVOLUTION_API_KEY, "Content-Type": "application/json"}


class SendMessageRequest(BaseModel):
    phone: str
    message: str


class SendMediaRequest(BaseModel):
    phone: str
    media_url: str
    caption: str = ""
    media_type: str = "document"
    file_name: str = "document.pdf"


class DebtNotifierConfigRequest(BaseModel):
    enabled: Optional[bool] = None
    interval_seconds: Optional[int] = None
    period_days: Optional[int] = None


@router.get("/status")
async def get_whatsapp_status(current_user: dict = Depends(get_current_user)):
    """Get WhatsApp connection status via Evolution API"""
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(
                f"{EVOLUTION_API_URL}/instance/connectionState/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
            )
            response.raise_for_status()
            data = response.json()
            instance = data.get("instance", {})
            state = instance.get("state", "unknown")
            connected = state == "open"
            return {
                "status": "connected" if connected else "disconnected",
                "state": state,
                "instance": EVOLUTION_INSTANCE,
            }
    except httpx.HTTPError as e:
        raise HTTPException(status_code=503, detail=f"Evolution API unavailable: {str(e)}")


@router.get("/qr")
async def get_whatsapp_qr(current_user: dict = Depends(get_current_user)):
    """Get WhatsApp QR code for connection via Evolution API"""
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            # First check if already connected
            state_resp = await client.get(
                f"{EVOLUTION_API_URL}/instance/connectionState/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
            )
            if state_resp.status_code == 200:
                state_data = state_resp.json()
                if state_data.get("instance", {}).get("state") == "open":
                    return {"qr_code": None, "status": "connected"}

            # Request QR code
            response = await client.get(
                f"{EVOLUTION_API_URL}/instance/connect/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
            )
            response.raise_for_status()
            data = response.json()
            base64_qr = data.get("base64")
            if base64_qr:
                return {"qr_code": base64_qr, "status": "qr_ready"}
            return {"qr_code": None, "status": "waiting"}
    except httpx.HTTPError as e:
        raise HTTPException(status_code=503, detail=f"Evolution API unavailable: {str(e)}")


@router.post("/send")
async def send_whatsapp_message(
    request: SendMessageRequest,
    current_user: dict = Depends(get_current_user),
):
    """Send a WhatsApp text message via Evolution API"""
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                f"{EVOLUTION_API_URL}/message/sendText/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
                json={
                    "number": request.phone,
                    "text": request.message,
                },
            )
            response.raise_for_status()
            return {"success": True, "data": response.json()}
    except httpx.HTTPError as e:
        status = getattr(getattr(e, "response", None), "status_code", 500)
        if status == 404:
            raise HTTPException(status_code=503, detail="WhatsApp not connected")
        raise HTTPException(status_code=500, detail=f"Failed to send message: {str(e)}")


@router.post("/send-media")
async def send_whatsapp_media(
    request: SendMediaRequest,
    current_user: dict = Depends(get_current_user),
):
    """Send a WhatsApp media message (PDF/document) via Evolution API"""
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                f"{EVOLUTION_API_URL}/message/sendMedia/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
                json={
                    "number": request.phone,
                    "mediatype": request.media_type,
                    "media": request.media_url,
                    "caption": request.caption,
                    "fileName": request.file_name,
                },
            )
            response.raise_for_status()
            return {"success": True, "data": response.json()}
    except httpx.HTTPError as e:
        status = getattr(getattr(e, "response", None), "status_code", 500)
        if status == 404:
            raise HTTPException(status_code=503, detail="WhatsApp not connected")
        raise HTTPException(status_code=500, detail=f"Failed to send media: {str(e)}")


@router.post("/logout")
async def logout_whatsapp_session(current_user: dict = Depends(get_current_user)):
    """Logout WhatsApp session (keeps instance intact, just disconnects)."""
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.delete(
                f"{EVOLUTION_API_URL}/instance/logout/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
            )
            return {"success": True, "message": "Déconnexion effectuée"}
    except httpx.HTTPError as e:
        raise HTTPException(status_code=503, detail=f"Evolution API unavailable: {str(e)}")


@router.post("/restart")
async def restart_whatsapp_session(current_user: dict = Depends(get_current_user)):
    """Restart WhatsApp session: logout then reconnect."""
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            # Just logout, don't delete
            try:
                await client.delete(
                    f"{EVOLUTION_API_URL}/instance/logout/{EVOLUTION_INSTANCE}",
                    headers=HEADERS,
                )
            except Exception:
                pass
            await asyncio.sleep(1)
            # Reconnect to get a fresh QR
            resp = await client.get(
                f"{EVOLUTION_API_URL}/instance/connect/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
            )
            return {"success": True, "message": "Session redémarrée"}
    except httpx.HTTPError as e:
        raise HTTPException(status_code=503, detail=f"Evolution API unavailable: {str(e)}")


@router.post("/refresh-qr")
async def refresh_whatsapp_qr(current_user: dict = Depends(get_current_user)):
    """Force a fresh QR code by restarting the connection (no delete/recreate)."""
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            # Just call connect — Evolution API returns a fresh QR each time
            # the instance is in 'connecting' or 'close' state.
            resp = await client.get(
                f"{EVOLUTION_API_URL}/instance/connect/{EVOLUTION_INSTANCE}",
                headers=HEADERS,
            )
            resp.raise_for_status()
            data = resp.json()
            base64_qr = data.get("base64")
            if base64_qr:
                return {"qr_code": base64_qr, "status": "qr_ready"}
            return {"qr_code": None, "status": "waiting"}
    except httpx.HTTPError as e:
        raise HTTPException(status_code=503, detail=f"Evolution API unavailable: {str(e)}")


@router.get("/debt-notifier/config")
async def get_debt_notifier_config(current_user: dict = Depends(get_current_user)):
    """Get debt notifier runtime configuration."""
    return debt_notifier.get_runtime_config()


@router.post("/debt-notifier/config")
async def update_debt_notifier_config(
    request: DebtNotifierConfigRequest,
    current_user: dict = Depends(get_current_user),
):
    """Update debt notifier runtime configuration (persisted in DB)."""
    debt_notifier.update_runtime_config(
        enabled=request.enabled,
        interval_seconds=request.interval_seconds,
        period_days=request.period_days,
    )
    return {"success": True, "config": debt_notifier.get_runtime_config()}
