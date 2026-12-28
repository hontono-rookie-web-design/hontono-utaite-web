"""Cloudflare D1 REST API client for backend scripts.
バックエンドスクリプト用の Cloudflare D1 REST API クライアント。
"""

import requests


class CloudflareD1Client:
    """Communicate with Cloudflare D1 through its REST API.
    REST API 経由で Cloudflare D1 と通信する。
    """

    def __init__(
        self,
        account_id: str,
        database_id: str,
        api_token: str,
    ):
        if not all([account_id, database_id, api_token]):
            raise ValueError("Cloudflare D1 credentials are required")

        self.url = (
            "https://api.cloudflare.com/client/v4/"
            f"accounts/{account_id}/d1/database/{database_id}/query"
        )
        self.api_token = api_token

    def query(
        self,
        sql: str,
        params: list | None = None,
    ) -> list[dict]:
        """Execute a parameterized SQL query.
        パラメータ化した SQL クエリを実行する。
        """
        response = requests.post(
            self.url,
            headers={
                "Authorization": f"Bearer {self.api_token}",
                "Content-Type": "application/json",
            },
            json={
                "sql": sql,
                "params": params if params is not None else [],
            },
            timeout=30,
        )

        response.raise_for_status()
        data = response.json()

        if not data.get("success"):
            raise RuntimeError("Cloudflare D1 query failed")

        results = data.get("result", [])
        if not results or not all(result.get("success") for result in results):
            raise RuntimeError("Cloudflare D1 query returned no successful result")

        return [row for result in results for row in result.get("results", [])]


def fetch_videos(
    client: CloudflareD1Client,
    status: str | None = None,
) -> list[dict]:
    """Fetch videos from Cloudflare D1.
    Cloudflare D1 から動画を取得する。

    Returns the same list[dict] structure as the local SQLite client.
    ローカルの SQLite クライアントと同じ list[dict] 構造を返す。
    """
    if status is None:
        return client.query("SELECT * FROM videos ORDER BY video_id")

    return client.query(
        "SELECT * FROM videos WHERE status = ? ORDER BY video_id",
        [status],
    )
