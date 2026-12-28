"""Tests for verified Niconico collection.
ニコニコの収集データの検証に関するテスト。
"""

from unittest.mock import Mock

import pytest
import requests

from lib import verified_niconico


def video(video_id):
    return {
        "contentId": video_id,
        "title": "A &amp; B",
        "description": "Hello &amp; goodbye",
    }


def api_response(total, videos, status=200):
    response = Mock()
    response.raise_for_status.return_value = None
    response.json.return_value = {
        "meta": {
            "status": status,
            "totalCount": total,
        },
        "data": videos,
    }
    return response


def mock_pages(monkeypatch, *responses):
    get = Mock(side_effect=responses)
    monkeypatch.setattr(
        verified_niconico.requests,
        "get",
        get,
    )
    return get


def test_collects_multiple_pages(monkeypatch):
    get = mock_pages(
        monkeypatch,
        api_response(3, [video("sm1"), video("sm2")]),
        api_response(3, [video("sm3")]),
    )

    result = verified_niconico.fetch_verified_videos(
        "test",
        limit=2,
    )

    assert result.expected_total == 3
    assert result.page_count == 2
    assert len(result.videos) == 3

    assert get.call_count == 2
    assert get.call_args_list[0].kwargs["params"]["_offset"] == 0
    assert get.call_args_list[1].kwargs["params"]["_offset"] == 2


def test_decodes_html_entities(monkeypatch):
    mock_pages(
        monkeypatch,
        api_response(1, [video("sm1")]),
    )

    result = verified_niconico.fetch_verified_videos("test")

    assert result.videos[0]["title"] == "A & B"
    assert result.videos[0]["description"] == "Hello & goodbye"


def test_rejects_missing_page_results(monkeypatch):
    mock_pages(
        monkeypatch,
        api_response(3, [video("sm1"), video("sm2")]),
        api_response(3, []),
    )

    with pytest.raises(
        verified_niconico.IncompleteCollectionError,
        match="unexpected number",
    ):
        verified_niconico.fetch_verified_videos(
            "test",
            limit=2,
        )


def test_rejects_changed_total(monkeypatch):
    mock_pages(
        monkeypatch,
        api_response(3, [video("sm1"), video("sm2")]),
        api_response(4, [video("sm3")]),
    )

    with pytest.raises(
        verified_niconico.IncompleteCollectionError,
        match="total count changed",
    ):
        verified_niconico.fetch_verified_videos(
            "test",
            limit=2,
        )


def test_rejects_duplicate_ids(monkeypatch):
    mock_pages(
        monkeypatch,
        api_response(2, [video("sm1"), video("sm1")]),
    )

    with pytest.raises(
        verified_niconico.IncompleteCollectionError,
        match="duplicate",
    ):
        verified_niconico.fetch_verified_videos(
            "test",
            limit=2,
        )


def test_rejects_missing_metadata(monkeypatch):
    response = api_response(1, [video("sm1")])
    response.json.return_value = {
        "data": [video("sm1")],
    }

    mock_pages(monkeypatch, response)

    with pytest.raises(
        verified_niconico.IncompleteCollectionError,
        match="metadata",
    ):
        verified_niconico.fetch_verified_videos("test")


def test_propagates_http_errors(monkeypatch):
    response = Mock()
    response.raise_for_status.side_effect = requests.HTTPError(
        "503 Service Unavailable"
    )

    mock_pages(monkeypatch, response)

    with pytest.raises(requests.HTTPError):
        verified_niconico.fetch_verified_videos("test")


def test_handles_zero_results(monkeypatch):
    mock_pages(
        monkeypatch,
        api_response(0, []),
    )

    result = verified_niconico.fetch_verified_videos("test")

    assert result.expected_total == 0
    assert result.videos == []


def test_rejects_invalid_limits():
    for limit in (0, 101, -1, True):
        with pytest.raises(ValueError):
            verified_niconico.fetch_verified_videos(
                "test",
                limit=limit,
            )
