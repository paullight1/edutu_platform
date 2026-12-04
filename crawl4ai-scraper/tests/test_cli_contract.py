import asyncio

import httpx
import pytest

from cli import ScraperCLI


def run_with_api(monkeypatch, handler, operation):
    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client(transport=httpx.MockTransport(handler), **kwargs))
    return asyncio.run(operation(ScraperCLI()))


def test_named_source_uses_registered_id(monkeypatch):
    paths = []

    def handle(req):
        paths.append(req.url.path)
        if req.method == "GET":
            return httpx.Response(200, json=[{"id": 3, "name": "Scholars 4 Dev"}])
        import json
        assert json.loads(req.content) == {"sourceId": 3, "allSources": False, "maxPages": 3}
        return httpx.Response(200, json={"success": True})

    assert run_with_api(monkeypatch, handle, lambda cli: cli.scrape("scholars_4_dev"))["success"]
    assert paths == ["/api/scraper/sources", "/api/scraper/run"]


def test_run_failures_reach_command_exit_handler(monkeypatch):
    def handle(req):
        return httpx.Response(200, json={"success": False, "error": "Unable to persist."})
    with pytest.raises(RuntimeError, match="persist"):
        run_with_api(monkeypatch, handle, lambda cli: cli.scrape(all_sources=True))


def test_disconnected_cli_does_not_report_local_saves(monkeypatch):
    def offline(req):
        raise httpx.ConnectError("offline", request=req)
    with pytest.raises(httpx.ConnectError):
        run_with_api(monkeypatch, offline, lambda cli: cli.scrape(all_sources=True))
    assert asyncio.run(ScraperCLI().scrape(all_sources=True, dry_run=True))["dry_run"]


def test_standalone_save_exits_before_starting_a_crawl_without_a_database(monkeypatch, tmp_path):
    from pathlib import Path
    import subprocess
    import sys

    for key in ("SUPABASE_URL", "VITE_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "VITE_SUPABASE_ANON_KEY"):
        monkeypatch.delenv(key, raising=False)
    script = Path(__file__).resolve().parents[1] / "main.py"
    result = subprocess.run(
        [sys.executable, str(script), "--all", "--save"], cwd=tmp_path,
        capture_output=True, text=True, timeout=10,
    )
    assert result.returncode != 0
    assert "Supabase URL and key are required" in result.stderr
    assert "Saved to DB" not in result.stdout
