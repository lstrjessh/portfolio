"""Capture posters from the live viewer's exact default camera and materials.

Run while the portfolio runs locally. Uses Playwright if installed, otherwise
connects directly to local Chromium via Chrome DevTools Protocol (websockets).
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
from io import BytesIO
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image

DESIGNS = [
    ('3D Scanner', 'scanner'),
    ('Handheld Clamp Meter', 'clamp-meter'),
    ('Portable Spectrophotometer', 'spectrophotometer'),
    ('Auto-Sealing SmartBin', 'smartbin'),
    ('GeoSafe Monitoring Node', 'geosafe-node'),
    ('Model House', 'model-house'),
]


def find_chromium() -> Path | None:
    browsers = Path(os.environ.get('LOCALAPPDATA', '')) / 'ms-playwright'
    matches = sorted(browsers.glob('chromium-*/chrome-win*/chrome.exe'), reverse=True)
    return matches[0] if matches else None


def save_poster(title: str, data_url: str, img_src: str) -> None:
    image = Image.open(BytesIO(base64.b64decode(data_url.split(',', 1)[1]))).convert('RGBA')
    if not image.getbbox():
        raise ValueError(f'Empty capture: {title}')
    parsed = urlparse(img_src)
    poster_path = parse_qs(parsed.query).get('url', [parsed.path])[0]
    destination = Path('public') / urlparse(poster_path).path.lstrip('/')
    if not destination.resolve().is_relative_to(Path('public').resolve()):
        raise ValueError('Poster path is outside public/')
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination, 'WEBP', quality=94, method=6)
    print('Saved', title, image.size, '->', destination, flush=True)


def capture_with_playwright(url: str, target_title: str | None) -> None:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        executable = find_chromium()
        browser = p.chromium.launch(
            executable_path=str(executable) if executable else None,
            args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        )
        page = browser.new_page(viewport={'width': 1440, 'height': 1000}, reduced_motion='reduce')
        page.goto(url, wait_until='networkidle')
        for title, _folder in DESIGNS:
            if target_title and target_title != title:
                continue
            entry = page.locator('.design-entry').filter(has=page.get_by_role('heading', name=title, exact=True))
            viewer = entry.locator('.design-viewer')
            viewer.scroll_into_view_if_needed()
            viewer.get_by_role('button', name='Reset view').wait_for(timeout=60_000)
            viewer.evaluate("e=>{e.style.boxSizing='content-box';e.style.width='1600px';e.style.height='1280px'}")
            aria = entry.locator('canvas').get_attribute('aria-label')
            page.wait_for_function(
                '(label)=>[...document.querySelectorAll("canvas")].find(c=>c.getAttribute("aria-label")===label)?.width===1600',
                arg=aria,
            )
            data = viewer.evaluate(
                "e=>{[...e.querySelectorAll('button')].find(b=>b.textContent.includes('Reset view')).click();return e.querySelector('canvas').toDataURL('image/png')}"
            )
            img_src = viewer.locator('img').get_attribute('src') or ''
            save_poster(title, data, img_src)
            viewer.evaluate("e=>{e.style.boxSizing='';e.style.width='';e.style.height=''}")
        browser.close()


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


async def _capture_with_cdp(url: str, target_title: str | None) -> None:
    import websockets

    executable = find_chromium()
    if not executable:
        raise RuntimeError('Chromium executable not found under LOCALAPPDATA/ms-playwright.')

    port = _free_port()
    with tempfile.TemporaryDirectory(prefix='poster-cdp-') as profile:
        proc = subprocess.Popen(
            [
                str(executable),
                '--headless=new',
                f'--remote-debugging-port={port}',
                f'--user-data-dir={profile}',
                '--window-size=1440,1000',
                '--use-gl=angle',
                '--use-angle=swiftshader',
                '--enable-unsafe-swiftshader',
                '--no-first-run',
                '--no-default-browser-check',
                'about:blank',
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            ws_url = None
            for _ in range(80):
                try:
                    with urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list', timeout=1) as resp:
                        targets = json.loads(resp.read().decode())
                    page_target = next((t for t in targets if t.get('type') == 'page'), None)
                    if page_target:
                        ws_url = page_target['webSocketDebuggerUrl']
                        break
                except Exception:
                    await asyncio.sleep(0.15)
            if not ws_url:
                raise RuntimeError('Timed out waiting for Chromium CDP target.')

            async with websockets.connect(ws_url, max_size=64 * 1024 * 1024) as ws:
                msg_id = 0

                async def cdp(method: str, params: dict | None = None):
                    nonlocal msg_id
                    msg_id += 1
                    cur = msg_id
                    await ws.send(json.dumps({'id': cur, 'method': method, 'params': params or {}}))
                    while True:
                        raw = json.loads(await ws.recv())
                        if raw.get('id') == cur:
                            if 'error' in raw:
                                raise RuntimeError(f'CDP {method} error: {raw["error"]}')
                            return raw.get('result', {})

                async def js(expr: str):
                    res = await cdp(
                        'Runtime.evaluate',
                        {'expression': expr, 'awaitPromise': True, 'returnByValue': True},
                    )
                    if 'exceptionDetails' in res:
                        raise RuntimeError(f'JS error: {res["exceptionDetails"]}')
                    return res.get('result', {}).get('value')

                await cdp('Page.enable')
                await cdp('Emulation.setDeviceMetricsOverride', {
                    'width': 1440, 'height': 1000, 'deviceScaleFactor': 1, 'mobile': False,
                })
                await cdp('Emulation.setEmulatedMedia', {
                    'features': [{'name': 'prefers-reduced-motion', 'value': 'reduce'}],
                })
                await cdp('Page.navigate', {'url': url})

                # Wait for DOM ready and entries mounted
                for _ in range(100):
                    count = await js("document.querySelectorAll('.design-entry').length")
                    if count and count > 0:
                        break
                    await asyncio.sleep(0.15)

                for title, _folder in DESIGNS:
                    if target_title and target_title != title:
                        continue
                    title_json = json.dumps(title)
                    # Scroll viewer into view so lazy loader triggers
                    found = await js(f"""(() => {{
                        const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                        if (!e) return false;
                        e.querySelector('.design-viewer').scrollIntoView({{ block: 'center' }});
                        return true;
                    }})()""")
                    if not found:
                        raise RuntimeError(f'Design entry not found on page: {title}')

                    # Trigger Reset view and capture on the exact animation frame after render
                    async def capture_current(label_suffix=''):
                        deadline = time.time() + 90
                        while time.time() < deadline:
                            ready = await js(f"""(() => {{
                                const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                                return !![...e.querySelectorAll('button')].find(b => b.textContent.includes('Reset view'));
                            }})()""")
                            if ready:
                                break
                            await asyncio.sleep(0.2)
                        else:
                            raise TimeoutError(f'Timed out waiting for 3D viewer to load: {title} {label_suffix}')

                        await js(f"""(() => {{
                            const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                            const v = e.querySelector('.design-viewer');
                            v.style.boxSizing = 'content-box';
                            v.style.width = '1600px';
                            v.style.height = '1280px';
                        }})()""")

                        deadline = time.time() + 30
                        while time.time() < deadline:
                            w = await js(f"""(() => {{
                                const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                                const c = e.querySelector('canvas');
                                return c ? [c.width, c.height] : null;
                            }})()""")
                            if w == [1600, 1280]:
                                break
                            await asyncio.sleep(0.1)

                        payload = await js(f"""new Promise(resolve => {{
                            const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                            const btn = [...e.querySelectorAll('button')].find(b => b.textContent.includes('Reset view'));
                            const canvas = e.querySelector('canvas');
                            const img = e.querySelector('img');
                            btn.click();
                            requestAnimationFrame(() => {{
                                resolve({{ data: canvas.toDataURL('image/png'), src: img.getAttribute('src') || '' }});
                            }});
                        }})""")
                        save_poster(f'{title}{label_suffix}', payload['data'], payload['src'])

                        await js(f"""(() => {{
                            const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                            const v = e.querySelector('.design-viewer');
                            v.style.boxSizing = '';
                            v.style.width = '';
                            v.style.height = '';
                        }})()""")

                    await capture_current()

                    # If the card has version carousel buttons, step through alternate versions too
                    has_next = await js(f"""(() => {{
                        const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                        return !!e.querySelector('.design-carousel-next');
                    }})()""")
                    if has_next:
                        seen = {await js(f"""(() => {{
                            const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                            return e.querySelector('.design-version-badge')?.textContent?.trim() || '';
                        }})()""")}
                        while True:
                            await js(f"""(() => {{
                                const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                                e.querySelector('.design-carousel-next').click();
                            }})()""")
                            await asyncio.sleep(0.25)
                            ver = await js(f"""(() => {{
                                const e = [...document.querySelectorAll('.design-entry')].find(el => el.querySelector('h2')?.textContent?.trim() === {title_json});
                                return e.querySelector('.design-version-badge')?.textContent?.trim() || '';
                            }})()""")
                            if ver in seen:
                                break
                            seen.add(ver)
                            await capture_current(f' ({ver})')
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--url', default='http://localhost:3000/designs')
    parser.add_argument('--title', help='Capture a single design by its title')
    args = parser.parse_args()
    try:
        import playwright  # noqa: F401
        capture_with_playwright(args.url, args.title)
    except ModuleNotFoundError:
        asyncio.run(_capture_with_cdp(args.url, args.title))


if __name__ == '__main__':
    main()
