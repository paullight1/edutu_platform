import argparse
import asyncio
import json
import logging
import os
import sys

import httpx
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)


class ScraperCLI:
    def __init__(self):
        self.base_url = os.getenv("SCRAPER_API_URL", "http://localhost:3001").rstrip("/")
        self.api_key = os.getenv("API_KEY", "")

    def _get_headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    async def scrape(
        self,
        source: str = None,
        all_sources: bool = False,
        max_pages: int = 3,
        dry_run: bool = False,
    ):
        if bool(source) == all_sources or max_pages < 1:
            raise ValueError("Choose one of --source or --all and a positive --max-pages.")
        payload = {"allSources": all_sources, "maxPages": max_pages}
        if source and str(source).isdecimal() and int(source) > 0:
            payload["sourceId"] = int(source)
        elif source:
            if dry_run:
                return {"dry_run": True, "source": source, "payload": payload}
            def normalized(value):
                return " ".join(str(value).casefold().replace("_", " ").replace("-", " ").split())
            matches = [row["id"] for row in await self.list_sources()
                       if normalized(row.get("name", "")) == normalized(source)]
            if len(matches) != 1:
                raise ValueError("Use a unique source name or a numeric ID from list-sources.")
            payload["sourceId"] = matches[0]
        if dry_run:
            return {"dry_run": True, "payload": payload}
        return await self.request("POST", "run", json=payload)

    async def request(self, method, path, **kwargs):
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.request(method, f"{self.base_url}/api/scraper/{path}",
                                            headers=self._get_headers(), **kwargs)
            response.raise_for_status()
            result = response.json()
            if isinstance(result, dict) and (result.get("success") is False or result.get("error")):
                raise RuntimeError(result.get("error") or "The scraper operation failed.")
            return result

    async def status(self):
        return await self.request("GET", "run/status")

    async def add_source(self, url: str, name: str, selectors: str = None):
        payload = {
            "url": url,
            "name": name,
            "config": json.loads(selectors) if selectors else {},
        }

        return await self.request("POST", "sources", json=payload)

    async def list_sources(self):
        return await self.request("GET", "sources")


async def main():
    parser = argparse.ArgumentParser(description="Edutu Scholarship Scraper CLI")
    subparsers = parser.add_subparsers(dest="command", required=True, help="Commands")

    scrape_parser = subparsers.add_parser("scrape", help="Start scraping")
    selection = scrape_parser.add_mutually_exclusive_group(required=True)
    selection.add_argument("--source", type=str, help="Source to scrape")
    selection.add_argument("--all", dest="all_sources", action="store_true", help="Scrape all sources")
    scrape_parser.add_argument("--max-pages", type=int, default=3, help="Max pages per source")
    scrape_parser.add_argument("--dry-run", action="store_true", help="Dry run (no actual scrape)")

    subparsers.add_parser("status", help="Check scraper status")

    add_parser = subparsers.add_parser("add-source", help="Add a new source")
    add_parser.add_argument("--url", required=True, help="Source URL")
    add_parser.add_argument("--name", required=True, help="Source name")
    add_parser.add_argument("--selectors", type=str, help="CSS selectors JSON")

    subparsers.add_parser("list-sources", help="List all sources")

    args = parser.parse_args()

    if not args.command:
        parser.print_help()
        return

    cli = ScraperCLI()

    if args.command == "scrape":
        result = await cli.scrape(
            source=args.source,
            all_sources=args.all_sources,
            max_pages=args.max_pages,
            dry_run=args.dry_run,
        )
        print(json.dumps(result, indent=2))

    elif args.command == "status":
        result = await cli.status()
        print(json.dumps(result, indent=2))

    elif args.command == "add-source":
        result = await cli.add_source(args.url, args.name, args.selectors)
        print(json.dumps(result, indent=2))

    elif args.command == "list-sources":
        result = await cli.list_sources()
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except (ValueError, RuntimeError, httpx.HTTPError) as error:
        logger.error("%s", error)
        sys.exit(1)
