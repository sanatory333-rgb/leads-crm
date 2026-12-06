import json
import random
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urljoin

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parent
LEADS_PATH = ROOT / "leads.json"
MAX_RESULTS = 25
MAX_LEADS = 150
NICHES = [
    "Шиномонтаж Дніпро",
    "Автосервіс СТО Дніпро",
    "Послуги електрика Дніпро",
    "Сантехнік Дніпро",
    "Зварювальні роботи Дніпро",
    "Покрівля дахів Дніпро",
    "Ремонт квартир Дніпро",
    "Меблі на замовлення Дніпро",
    "Металопластикові вікна Дніпро",
    "Автомийка дітейлінг Дніпро",
    "Ремонт побутової техніки Дніпро",
    "Вантажоперевезення Дніпро",
    "Клінінг прибирання Дніпро",
    "Стоматологія Дніпро",
    "Косметологія Дніпро",
    "Барбершоп Дніпро",
    "Будівництво будинків Дніпро",
    "Авторозборка Дніпро",
]
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)


def normalized_phone(phone):
    return re.sub(r"\D", "", phone or "")


def detail_text(page, selector):
    button = page.locator(selector).first
    try:
        button.wait_for(state="attached", timeout=2500)
        value = button.get_attribute("aria-label") or button.inner_text(timeout=1000)
    except PlaywrightTimeoutError:
        return ""
    return value.split(":", 1)[1].strip() if ":" in value else value.strip()


def parse_rating(page):
    try:
        text = page.locator('div.F7nice span[aria-hidden="true"]').first.inner_text(timeout=1200)
        match = re.search(r"\d+(?:[.,]\d+)?", text)
        rating = float(match.group(0).replace(",", ".")) if match else None
    except PlaywrightTimeoutError:
        rating = None

    try:
        label = page.locator(
            'div.F7nice span[aria-label*="відгук"], div.F7nice span[aria-label*="review"]'
        ).first.get_attribute("aria-label", timeout=1200)
        match = re.search(r"[\d,.]+", label or "")
        reviews = int(re.sub(r"\D", "", match.group(0))) if match else None
    except PlaywrightTimeoutError:
        reviews = None
    return rating, reviews


def collect_place_links(page):
    feed = page.locator('div[role="feed"]').first
    feed.wait_for(state="visible", timeout=20000)
    links = {}
    stagnant_rounds = 0
    previous_count = -1

    while len(links) < MAX_RESULTS and stagnant_rounds < 5:
        for item in page.locator('a[href*="/maps/place/"]').all():
            try:
                href = item.get_attribute("href")
                name = item.get_attribute("aria-label") or item.inner_text(timeout=500)
                if href and name:
                    links[urljoin(page.url, href)] = name.strip()
            except PlaywrightTimeoutError:
                continue

        stagnant_rounds = stagnant_rounds + 1 if len(links) == previous_count else 0
        previous_count = len(links)
        feed.evaluate("(element) => element.scrollBy({top: 650, behavior: 'instant'})")
        time.sleep(0.8)
    return list(links.items())[:MAX_RESULTS]


def scrape_place(context, url, list_name, search_query):
    page = context.new_page()
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        page.locator("h1.DUwDvf").wait_for(state="visible", timeout=12000)
        name = page.locator("h1.DUwDvf").inner_text().strip() or list_name
        category = detail_text(page, 'button[jsaction*="category"]')
        if not category:
            try:
                category = page.locator("button.DkEaL").first.inner_text(timeout=1000).strip()
            except PlaywrightTimeoutError:
                category = ""
        address = detail_text(page, 'button[data-item-id="address"]')
        phone = detail_text(page, 'button[data-item-id^="phone:tel:"]')
        if not phone:
            return None

        website_button = page.locator('a[data-item-id="authority"]').first
        try:
            website = website_button.get_attribute("href", timeout=1500) or ""
        except PlaywrightTimeoutError:
            website = ""
        rating, reviews = parse_rating(page)
        return {
            "name": name,
            "category": category,
            "address": address,
            "rating": rating,
            "reviews": reviews,
            "phone": phone,
            "has_website": bool(website),
            "website": website,
            "maps_url": page.url,
            "search_query": search_query,
            "priority": not bool(website),
            "scraped_at": datetime.now(timezone.utc).isoformat(),
        }
    except PlaywrightTimeoutError as error:
        print("  Пропуск: карточка не загрузилась ({})".format(error))
        return None
    finally:
        page.close()


def load_existing():
    if not LEADS_PATH.exists():
        return []
    with LEADS_PATH.open("r", encoding="utf-8") as file:
        leads = json.load(file)
    if not isinstance(leads, list):
        raise ValueError("leads.json має містити JSON-масив.")
    return [lead for lead in leads if isinstance(lead, dict)]


def merge_and_save(new_leads):
    indexed = {}
    for lead in load_existing() + new_leads:
        phone_key = normalized_phone(lead.get("phone"))
        place_key = lead.get("maps_url") or (
            str(lead.get("name", "")).casefold(),
            str(lead.get("address", "")).casefold(),
        )
        identity = ("phone", phone_key) if phone_key else ("place", place_key)
        indexed[identity] = lead

    merged = sorted(
        indexed.values(),
        key=lambda lead: lead.get("scraped_at", ""),
        reverse=True,
    )[:MAX_LEADS]
    temporary_path = LEADS_PATH.with_suffix(".json.tmp")
    with temporary_path.open("w", encoding="utf-8") as file:
        json.dump(merged, file, ensure_ascii=False, indent=2)
        file.write("\n")
    temporary_path.replace(LEADS_PATH)
    return merged


def main():
    search_query = random.choice(NICHES)
    search_url = "https://www.google.com/maps/search/" + quote(search_query)
    print("Ніша цього запуску: {}".format(search_query))
    scraped = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(locale="uk-UA", user_agent=USER_AGENT)
        context.route(
            "**/*",
            lambda route: route.abort()
            if route.request.resource_type in {"image", "font"}
            else route.continue_(),
        )
        try:
            page = context.new_page()
            page.goto(search_url, wait_until="domcontentloaded", timeout=45000)
            places = collect_place_links(page)
            print("Знайдено карток: {}".format(len(places)))
            for index, (url, list_name) in enumerate(places, start=1):
                print("[{}/{}] {}".format(index, len(places), list_name))
                lead = scrape_place(context, url, list_name, search_query)
                if lead:
                    scraped.append(lead)
                time.sleep(0.4)
        finally:
            context.close()
            browser.close()

    merged = merge_and_save(scraped)
    hot_count = sum(1 for lead in scraped if lead["priority"])
    print(
        "Зібрано {} нових/оновлених карток; гарячих: {}; записано в leads.json: {}.".format(
            len(scraped), hot_count, len(merged)
        )
    )
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print("Помилка парсера: {}".format(error), file=sys.stderr)
        raise
