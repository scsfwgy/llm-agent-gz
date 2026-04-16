from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path('/Users/mateolim/MateoLim/kotlinProjects/Web3PanelV2/llm-agent-gz')
html = root / 'frontend' / 'token-usage.html'
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    page.goto(html.as_uri())
    page.wait_for_load_state('domcontentloaded')
    page.wait_for_timeout(500)
    body = page.locator('body').inner_text()
    print('has-key-input' if page.locator('#tokenKeyInput').count() else 'missing-key-input')
    print('has-analysis-title' if 'Token 使用分析' in body else 'missing-analysis-title')
    browser.close()
