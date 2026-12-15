"""Offline single-file UI checks. Requires Node 24, Python Playwright and Chromium."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent


def node(work, script, *args):
    return subprocess.check_output(["node", HERE / script, *args], cwd=work, timeout=30)


def run(work, engine):
    node(work, "build.js")
    node(work, "measure.js", "--export", work)
    cases = json.loads((work / "expected.json").read_bytes())
    browser = engine.chromium.launch(executable_path=os.environ.get("UPSG_CHROMIUM") or shutil.which("chromium"))
    page = browser.new_page(offline=True, viewport={"width": 760, "height": 560})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: errors.append(req.url) if req.url.startswith(("http:", "https:")) else None)
    page.goto((work / "UnityPackageSecurityGuard.html").as_uri())
    page.set_default_timeout(5000)
    choose = page.get_by_role("button", name="ファイルを選択")
    choose.focus()
    with page.expect_file_chooser():
        page.keyboard.press("Enter")
    for i, item in enumerate(cases):
        source = work / (item["name"] + ".unitypackage")
        cli = json.loads(node(work, "cli.js", source))
        assert cli["verdict"] == item["verdict"], item["name"]
        page.set_viewport_size({"width": 320 if i % 2 else 760, "height": 560})
        page.emulate_media(forced_colors="active" if i % 3 == 1 else "none",
                           color_scheme="dark" if i % 2 else "light")
        page.set_input_files("#file", source)
        page.locator("#verdict:focus").wait_for()
        assert page.title().endswith(f'{cli["verdict"]} ({len(cli["assets"])})')
        count = cli["inspection"]["incomplete"]
        assert page.inner_text("#incomplete") == f"{count} 件"
        page.locator("summary").press("Enter")
        page.select_option("#scope", "skipped")
        assert page.locator("ol > li").count() == count
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), item["name"]
        with page.expect_download() as event:
            page.locator("#save").press("Enter")
        assert json.loads(event.value.path().read_bytes()) == cli, item["name"]
        assert hashlib.sha256(source.read_bytes()).hexdigest() == cli["sha256"]
    # Cancel synchronously after selection, before even a tiny input can finish.
    page.evaluate("""() => {
        document.querySelector('#retry').click();
        if (document.activeElement.id !== 'cancel') throw Error('no cancel focus');
        document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
    }""")
    page.locator("#status:focus").wait_for()
    assert page.title().endswith("未判定") and not page.is_visible("article")
    page.locator("#retry").press("Enter")
    page.locator("#verdict:focus").wait_for()
    page.set_input_files("#file", {"name": "破損.unitypackage", "mimeType": "application/octet-stream", "buffer": b"123"})
    page.locator("#status:focus").wait_for()
    assert page.title().endswith("未判定") and not page.is_visible("article")
    assert not errors, errors
    print(f"{len(cases)} Chromium/CLI reports match; layout, keyboard, cancel, retry and failure passed")
    browser.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as playwright:
        run(Path(folder), playwright)
