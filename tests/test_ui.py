import sys
import tempfile
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE_URL = "http://127.0.0.1:8000"
PDF_PATH = str(Path("sample/Sound.pdf").resolve())
OUT_DIR = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("tests/screenshots")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def log(msg):
    print(msg, flush=True)


def wait_for_server(page):
    for attempt in range(30):
        try:
            page.goto(BASE_URL, wait_until="networkidle", timeout=5000)
            return
        except Exception:
            if attempt == 29:
                raise
            time.sleep(1)


def main():
    console_errors = []
    page_errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # 1. Verify system-theme default (dark) + pre-upload hero waveform
        dark_ctx = browser.new_context(viewport={"width": 1280, "height": 860}, color_scheme="dark")
        dark_page = dark_ctx.new_page()
        wait_for_server(dark_page)
        dark_theme = dark_page.evaluate("() => document.documentElement.dataset.theme")
        assert dark_theme == "dark", f"Expected dark theme from system preference, got {dark_theme}"
        dark_page.wait_for_timeout(250)
        dark_page.screenshot(path=str(OUT_DIR / "02_upload_dark.png"), full_page=True)
        # Mobile pre-upload check
        dark_page.set_viewport_size({"width": 390, "height": 844})
        dark_page.wait_for_timeout(200)
        dark_page.screenshot(path=str(OUT_DIR / "13_mobile_upload_390.png"), full_page=True)
        dark_ctx.close()
        log("Step 1 OK: Dark system default + pre-upload screenshots captured.")

        # 2. Verify non-Sound PDF shows plain prompt (no Sound example questions)
        other_ctx = browser.new_context(viewport={"width": 1280, "height": 860}, color_scheme="light")
        other_page = other_ctx.new_page()
        other_page.route(
            "**/upload",
            lambda route: route.fulfill(
                status=200,
                content_type="application/json",
                body='{"topicId":"mock1234","filename":"Optics.pdf","numChunks":12}',
            ),
        )
        other_page.goto(BASE_URL, wait_until="networkidle")
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tf:
            tf.write(b"%PDF-1.4 fake")
            fake_pdf = tf.name
        try:
            other_page.set_input_files("#pdf-input", fake_pdf)
            other_page.wait_for_selector("#study-stage:not(.hidden)")
            heading = other_page.locator("#examples-heading").text_content()
            chip_count = other_page.locator(".example-btn").count()
            assert heading == "Ask a question about this chapter", f"Unexpected heading: {heading}"
            assert chip_count == 0, f"Expected 0 Sound example chips for Optics.pdf, got {chip_count}"
            log("Step 2 OK: Non-Sound PDF hides Sound examples.")
        finally:
            Path(fake_pdf).unlink(missing_ok=True)
        other_ctx.close()

        # 3. Full live flow (light system default)
        ctx = browser.new_context(viewport={"width": 1280, "height": 860}, color_scheme="light")
        page = ctx.new_page()
        expect_simulated_500 = {"active": False}
        page.on(
            "console",
            lambda m: console_errors.append(m.text)
            if m.type == "error" and not (expect_simulated_500["active"] and "status of 500" in m.text)
            else None,
        )
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        page.goto(BASE_URL, wait_until="networkidle")
        assert page.evaluate("() => document.documentElement.dataset.theme") == "light"
        hero_h = page.locator("#wave-hero").bounding_box()["height"]
        assert 85 <= hero_h <= 110, f"Expected hero waveform ~96px tall, got {hero_h}"
        assert page.locator("#composer-bar").is_hidden(), "Composer should be hidden before upload"
        assert page.locator("#study-stage").is_hidden(), "Study stage should be hidden before upload"
        page.wait_for_timeout(250)
        page.screenshot(path=str(OUT_DIR / "01_upload_light.png"), full_page=True)
        log(f"Step 3 OK: Light pre-upload hero waveform height={hero_h:.0f}px, composer hidden.")

        # 4. Non-PDF upload validation
        with tempfile.NamedTemporaryFile(suffix=".txt", delete=False) as tf:
            tf.write(b"not a pdf")
            bad_txt = tf.name
        try:
            page.set_input_files("#pdf-input", bad_txt)
            page.wait_for_selector("#upload-error:not(.hidden)")
            err_msg = page.locator("#upload-error").text_content()
            assert "not a PDF" in err_msg, f"Unexpected non-PDF error: {err_msg}"
            page.screenshot(path=str(OUT_DIR / "03_non_pdf_error.png"), full_page=True)
            log(f"Step 4 OK: Non-PDF validation -> {err_msg}")
        finally:
            Path(bad_txt).unlink(missing_ok=True)

        # 5. Real upload of sample/Sound.pdf
        t0 = time.time()
        page.set_input_files("#pdf-input", PDF_PATH)
        page.wait_for_selector("#study-stage:not(.hidden)", timeout=120000)
        page.wait_for_timeout(300)
        assert page.locator("#composer-bar").is_visible()
        assert page.locator(".example-btn").count() == 4
        hdr_wave_h = page.locator("#wave-header").bounding_box()["height"]
        assert 20 <= hdr_wave_h <= 36, f"Expected header waveform ~28px, got {hdr_wave_h}"
        page.screenshot(path=str(OUT_DIR / "04_after_upload_light.png"), full_page=True)
        log(f"Step 5 OK: Uploaded Sound.pdf in {time.time() - t0:.2f}s, header wave={hdr_wave_h:.0f}px, 4 examples shown.")

        # Capture dark theme post-upload
        page.click("#theme-toggle")
        page.wait_for_timeout(200)
        page.screenshot(path=str(OUT_DIR / "05_after_upload_dark.png"), full_page=True)
        page.click("#theme-toggle")
        page.wait_for_timeout(150)

        # 6. Click example question -> check loading state + elapsed seconds + disabled Send
        t0 = time.time()
        page.locator(".example-btn").first.click()
        page.wait_for_selector(".turn-loading")
        loading_text = page.locator(".turn-loading").text_content()
        assert "Reading the chapter" in loading_text, f"Missing loading text: {loading_text}"
        assert page.locator("#send-btn").is_disabled(), "Send must be disabled while answering"
        page.wait_for_timeout(1200)
        loading_after = page.locator(".turn-loading").text_content()
        orb = page.locator(".turn-loading canvas")
        assert orb.count() == 1 and orb.is_visible(), "Expected Thinking Orb canvas in loading state"
        orb_box = orb.bounding_box()
        txt_box = page.locator(".turn-loading span").bounding_box()
        assert 60 <= orb_box["width"] <= 68 and 60 <= orb_box["height"] <= 68, f"Expected ~64px orb, got {orb_box}"
        assert orb_box["x"] + orb_box["width"] <= txt_box["x"] + 2, f"Orb should sit left of text: orb={orb_box}, text={txt_box}"
        orb_mid_y = orb_box["y"] + orb_box["height"] / 2
        txt_mid_y = txt_box["y"] + txt_box["height"] / 2
        assert abs(orb_mid_y - txt_mid_y) <= 4, f"Orb not vertically centred with text: orb_mid={orb_mid_y}, txt_mid={txt_mid_y}"
        page.screenshot(path=str(OUT_DIR / "06_loading_state.png"), full_page=True)
        # Toggle dark theme while loading to verify orb tracks data-theme live
        page.click("#theme-toggle")
        page.wait_for_timeout(200)
        assert page.evaluate("() => document.documentElement.dataset.theme") == "dark"
        page.screenshot(path=str(OUT_DIR / "06b_loading_dark.png"), full_page=True)
        page.click("#theme-toggle")
        page.wait_for_timeout(150)
        log(f"Step 6a OK: Loading state '{loading_text}' -> '{loading_after}', 64px orb centred left of text in both themes, Send disabled.")

        page.wait_for_function("() => !document.getElementById('send-btn').disabled", timeout=220000)
        page.wait_for_timeout(350)
        assert page.locator(".turn-loading").count() == 0, "Loading state must be removed after answer"
        q1_time = time.time() - t0
        body_text = page.locator("#qa-stream").text_content() or ""
        assert "score:" not in body_text.lower(), "Similarity scores must be hidden!"
        assert "**" not in body_text, "Raw ** markdown leaked!"

        img = page.locator(".figure-image").first
        assert img.is_visible(), "Expected inline diagram figure"
        nat_w = img.evaluate("el => el.naturalWidth")
        assert nat_w > 0, "Diagram image did not load"
        fig_title = page.locator(".figure-title").first.text_content()

        chips = page.locator(".page-chip")
        assert chips.count() >= 1, "Expected at least one page chip"
        chips.first.click()
        page.wait_for_selector(".source-excerpt:not(.hidden)")
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(120)
        page.screenshot(path=str(OUT_DIR / "08_answer_light.png"), full_page=True)

        # Test medium-zoom open & close
        img.click()
        page.wait_for_selector(".medium-zoom-image--opened", timeout=5000)
        page.wait_for_timeout(320)
        page.screenshot(path=str(OUT_DIR / "07_diagram_zoom.png"))
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)

        # Dark mode answer screenshot
        page.click("#theme-toggle")
        page.wait_for_timeout(200)
        page.screenshot(path=str(OUT_DIR / "09_answer_dark.png"), full_page=True)
        page.click("#theme-toggle")
        page.wait_for_timeout(150)
        log(f"Step 6b OK ({q1_time:.2f}s): Diagram '{fig_title}' (w={nat_w}), zoom OK, {chips.count()} page chips, scores hidden.")

        # 7. Off-topic refusal (real NOT_IN_CHAPTER backend path)
        t0 = time.time()
        page.fill("#question-input", "What is photosynthesis in plants?")
        page.click("#send-btn")
        page.wait_for_function("() => !document.getElementById('send-btn').disabled", timeout=220000)
        page.wait_for_timeout(250)
        last_turn = page.locator(".turn").last
        assert last_turn.locator(".refusal-note").count() == 1, "Expected calm refusal note"
        assert last_turn.locator(".turn-loading").count() == 0, "Loading state must be removed after refusal"
        assert last_turn.locator(".figure-frame").count() == 0, "Off-topic refusal must not show diagram"
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(150)
        page.screenshot(path=str(OUT_DIR / "10_refusal.png"), full_page=True)
        log(f"Step 7 OK ({time.time() - t0:.2f}s): Calm refusal rendered, no diagram.")

        # 8. Error + Retry state (simulate one 500 error, then fulfill mock success on Retry)
        attempts = {"count": 0}

        def intercept_once(route):
            attempts["count"] += 1
            if attempts["count"] == 1:
                route.fulfill(
                    status=500,
                    content_type="application/json",
                    body='{"detail":"Simulated server error for testing retry."}',
                )
            else:
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body='{"answer":"Retry succeeded cleanly.","sources":[{"page":3,"score":0.6,"text":"Excerpt from page 3."}],"image":null}',
                )

        expect_simulated_500["active"] = True
        page.route("**/chat", intercept_once)
        page.fill("#question-input", "Retry test question?")
        page.click("#send-btn")
        page.wait_for_selector(".error-state")
        assert page.locator(".turn-loading").count() == 0, "Loading state must be removed after error"
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(150)
        page.screenshot(path=str(OUT_DIR / "11_error_retry.png"), full_page=True)
        expect_simulated_500["active"] = False
        page.locator(".error-state button").click()
        page.wait_for_function("() => document.querySelectorAll('.turn-answer').length >= 2")
        assert "Retry succeeded cleanly." in page.locator(".turn").last.text_content()
        page.unroute("**/chat", intercept_once)
        log("Step 8 OK: Error state rendered and Retry button succeeded.")

        # 9. Mobile 390x844 check: zero overflow & header waveform clear of wordmark + theme toggle
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(250)
        overflow = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth")
        assert not overflow, "Horizontal overflow detected at 390px!"
        brand_box = page.locator(".brand").bounding_box()
        toggle_box = page.locator("#theme-toggle").bounding_box()
        wave_box = page.locator("#wave-header").bounding_box()
        assert wave_box["y"] >= max(brand_box["y"] + brand_box["height"], toggle_box["y"] + toggle_box["height"]) - 1, (
            f"Mobile header waveform overlaps row 1: wave={wave_box}, brand={brand_box}, toggle={toggle_box}"
        )
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(150)
        page.screenshot(path=str(OUT_DIR / "12_mobile_390.png"), full_page=False)
        log("Step 9 OK: Mobile 390px zero overflow, waveform cleanly below wordmark and theme toggle.")

        log(f"\nConsole errors ({len(console_errors)}): {console_errors}")
        log(f"Page errors ({len(page_errors)}): {page_errors}")
        ctx.close()
        browser.close()

        assert not console_errors, f"Console errors: {console_errors}"
        assert not page_errors, f"Page errors: {page_errors}"


if __name__ == "__main__":
    main()
