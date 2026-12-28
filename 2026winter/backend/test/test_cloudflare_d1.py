"""Tests for the Cloudflare D1 REST API client.
Cloudflare D1 REST API クライアントのテスト。
"""

from unittest.mock import Mock, patch

import pytest
import requests

from lib.cloudflare_d1 import CloudflareD1Client, fetch_videos


@pytest.fixture
def client():
    """Create a client with fake credentials.
    ダミーの認証情報でクライアントを作成する。
    """
    return CloudflareD1Client(
        account_id="test-account",
        database_id="test-database",
        api_token="test-token",
    )


def make_response(results=None, success=True):
    """Create a simulated Cloudflare API response.
    Cloudflare API の模擬応答を作成する。
    """
    response = Mock()
    response.raise_for_status.return_value = None
    response.json.return_value = {
        "success": success,
        "result": [
            {
                "success": success,
                "results": results if results is not None else [],
            }
        ],
    }
    return response


def test_missing_credentials():
    """Reject missing Cloudflare credentials.
    Cloudflare の認証情報が欠けている場合は拒否する。
    """
    with pytest.raises(ValueError):
        CloudflareD1Client("", "database", "token")

    with pytest.raises(ValueError):
        CloudflareD1Client("account", "", "token")

    with pytest.raises(ValueError):
        CloudflareD1Client("account", "database", "")


@patch("lib.cloudflare_d1.requests.post")
def test_query_returns_rows(mock_post, client):
    """Return database records as list[dict].
    データベースのレコードを list[dict] として返す。
    """
    expected = [
        {"video_id": "sm001", "title": "Video A"},
        {"video_id": "sm002", "title": "Video B"},
    ]
    mock_post.return_value = make_response(expected)

    result = client.query(
        "SELECT * FROM videos WHERE status = ?",
        ["ルーキー"],
    )

    assert result == expected

    mock_post.assert_called_once_with(
        client.url,
        headers={
            "Authorization": "Bearer test-token",
            "Content-Type": "application/json",
        },
        json={
            "sql": "SELECT * FROM videos WHERE status = ?",
            "params": ["ルーキー"],
        },
        timeout=30,
    )


@patch("lib.cloudflare_d1.requests.post")
def test_query_empty_results(mock_post, client):
    """A successful query may return no matching records.
    クエリが成功しても一致するレコードがない場合がある。
    """
    mock_post.return_value = make_response([])

    assert client.query("SELECT * FROM videos") == []


@patch("lib.cloudflare_d1.requests.post")
def test_query_api_failure(mock_post, client):
    """Reject a failed Cloudflare API response.
    失敗を示す Cloudflare API 応答を拒否する。
    """
    mock_post.return_value = make_response(success=False)

    with pytest.raises(RuntimeError, match="D1 query failed"):
        client.query("SELECT * FROM videos")


@patch("lib.cloudflare_d1.requests.post")
def test_query_http_failure(mock_post, client):
    """Propagate HTTP errors.
    HTTP エラーを呼び出し元に伝播させる。
    """
    mock_post.return_value.raise_for_status.side_effect = requests.HTTPError("HTTP 403")

    with pytest.raises(requests.HTTPError):
        client.query("SELECT * FROM videos")


@patch("lib.cloudflare_d1.requests.post")
def test_query_timeout(mock_post, client):
    """Propagate network timeouts.
    ネットワークのタイムアウトを呼び出し元に伝播させる。
    """
    mock_post.side_effect = requests.Timeout("Request timed out")

    with pytest.raises(requests.Timeout):
        client.query("SELECT * FROM videos")


@patch("lib.cloudflare_d1.requests.post")
def test_query_without_params(mock_post, client):
    """Queries without parameters should send an empty list.
    パラメータのないクエリでは空のリストを送信すること。
    """
    mock_post.return_value = make_response([{"count": 2}])

    result = client.query("SELECT COUNT(*) AS count FROM videos")

    assert result == [{"count": 2}]
    assert mock_post.call_args.kwargs["json"]["params"] == []


@patch("lib.cloudflare_d1.requests.post")
def test_query_missing_result(mock_post, client):
    """Reject responses without a result field.
    result フィールドのない応答を拒否する。
    """
    response = Mock()
    response.raise_for_status.return_value = None
    response.json.return_value = {
        "success": True,
    }
    mock_post.return_value = response

    with pytest.raises(RuntimeError, match="no successful result"):
        client.query("SELECT * FROM videos")


@patch("lib.cloudflare_d1.requests.post")
def test_query_failed_result(mock_post, client):
    """Reject failed queries even when the outer API succeeds.
    API 自体が成功しても失敗したクエリは拒否する。
    """
    response = Mock()
    response.raise_for_status.return_value = None
    response.json.return_value = {
        "success": True,
        "result": [
            {
                "success": False,
                "errors": [{"message": "SQL error"}],
            }
        ],
    }
    mock_post.return_value = response

    with pytest.raises(RuntimeError, match="no successful result"):
        client.query("SELECT * FROM videos")


@patch("lib.cloudflare_d1.requests.post")
def test_fetch_videos_all(mock_post, client):
    """Fetch all videos in a deterministic order.
    全動画を一定の順序で取得する。
    """
    expected = [
        {"video_id": "sm001", "title": "Video A"},
        {"video_id": "sm002", "title": "Video B"},
    ]
    mock_post.return_value = make_response(expected)

    result = fetch_videos(client)

    assert result == expected
    assert mock_post.call_args.kwargs["json"] == {
        "sql": "SELECT * FROM videos ORDER BY video_id",
        "params": [],
    }


@patch("lib.cloudflare_d1.requests.post")
def test_fetch_videos_by_status(mock_post, client):
    """Fetch videos from a specified participation category.
    指定した参加区分の動画を取得する。
    """
    expected = [
        {
            "video_id": "sm001",
            "title": "Video A",
            "status": "ルーキー",
        }
    ]
    mock_post.return_value = make_response(expected)

    result = fetch_videos(client, status="ルーキー")

    assert result == expected
    assert mock_post.call_args.kwargs["json"] == {
        "sql": ("SELECT * FROM videos " "WHERE status = ? ORDER BY video_id"),
        "params": ["ルーキー"],
    }
