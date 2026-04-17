"""
PDF Generator Service
Renders print endpoints using Playwright (headless Chromium) for pixel-perfect
PDF output that matches the browser's print view exactly.
Falls back to WeasyPrint if Playwright is unavailable.
"""

import asyncio
import base64
import logging
import os

logger = logging.getLogger(__name__)

PLAYWRIGHT_BROWSERS_PATH = "/opt/playwright-browsers"


async def generate_pdf_from_url(html_path: str) -> bytes:
    """Render a print endpoint with headless Chromium and export as PDF bytes."""
    port = os.getenv("PORT", "8000")
    url = f"http://127.0.0.1:{port}{html_path}"
    logger.info("PDF generator: rendering %s with Playwright", url)

    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", PLAYWRIGHT_BROWSERS_PATH)

    try:
        from playwright.async_api import async_playwright

        async with async_playwright() as p:
            browser = await p.chromium.launch(
                headless=True,
                args=["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
            )
            page = await browser.new_page()
            await page.goto(url, wait_until="networkidle", timeout=30000)
            pdf_bytes = await page.pdf(
                format="A4",
                print_background=True,
                margin={"top": "0", "right": "0", "bottom": "0", "left": "0"},
            )
            await browser.close()

        logger.info("PDF generator (Playwright): produced %d bytes", len(pdf_bytes))
        return pdf_bytes

    except Exception as e:
        logger.warning("Playwright failed (%s), falling back to WeasyPrint", e)
        return await _weasyprint_fallback(url, html_path)


async def _weasyprint_fallback(url: str, html_path: str) -> bytes:
    import httpx
    import weasyprint

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        html_content = resp.text

    loop = asyncio.get_event_loop()
    pdf_bytes = await loop.run_in_executor(
        None,
        lambda: weasyprint.HTML(string=html_content, base_url=url).write_pdf(),
    )
    logger.info("PDF generator (WeasyPrint fallback): produced %d bytes", len(pdf_bytes))
    return pdf_bytes


async def generate_pdf_base64(html_path: str) -> str:
    """Generate a PDF and return it as a raw base64 string (no data-URI prefix).

    Evolution API v2 sendMedia expects plain base64 + a separate mimetype field.
    """
    pdf_bytes = await generate_pdf_from_url(html_path)
    return base64.b64encode(pdf_bytes).decode("utf-8")
