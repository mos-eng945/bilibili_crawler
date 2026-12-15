"""推荐页全量搜索入库、数据库全局排序和关键词切换测试。"""

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from sqlmodel import Session, SQLModel, create_engine, select


REPO_DIR = Path(__file__).resolve().parents[1]
if str(REPO_DIR) not in sys.path:
    sys.path.insert(0, str(REPO_DIR))

import auth.main as app_main  # noqa: E402
from bilibili_crawler import parse_worker_output  # noqa: E402
from models import (  # noqa: E402
    Danmaku,
    RecommendSearchVideo,
    UpInfo,
    Video,
    VideoScore,
    VideoTag,
)


recommend_module = app_main.recommend


def build_item(index, title="Python 爬虫教程", view_count=None):
    """生成一条标准化 B 站搜索结果。"""
    return {
        "bvid": f"BV{index:010d}",
        "title": f"{title} {index}",
        "description": "编程学习教程",
        "mid": index,
        "up_name": f"老师 {index}",
        "partition_name": "计算机技术",
        "tags": ["Python", "爬虫"],
        "duration_seconds": 600,
        "cover_url": f"https://example.com/{index}.jpg",
        "view_count": index * 100 if view_count is None else view_count,
        "like_count": index * 10,
        "favorite_count": index,
        "danmaku_count": index,
        "published_at": f"2026-01-{index:02d} 10:00:00",
    }


class RecommendSearchTests(unittest.TestCase):
    """验证搜索结果全部入库后由数据库完成全局排序与分页。"""

    def setUp(self):
        self.engine = create_engine("sqlite://")
        SQLModel.metadata.create_all(self.engine)
        with Session(self.engine) as session:
            session.add(
                VideoScore(
                    bvid="BV0000000001",
                    popularity=0.9,
                    sentiment=0.6,
                    comment_quality=0.8,
                )
            )
            session.commit()

    def tearDown(self):
        self.engine.dispose()

    def test_all_results_saved_and_globally_sorted_across_pages(self):
        items = [build_item(index) for index in range(1, 26)]
        search_result = {
            "ok": True,
            "total": 1000,
            "items": items,
        }
        first_payload = recommend_module.RecommendRequest(
            query="Python 爬虫",
            page=1,
            limit=20,
            filters=recommend_module.RecommendFilters(sort_by="score"),
        )
        second_payload = recommend_module.RecommendRequest(
            query="Python 爬虫",
            page=2,
            limit=20,
            filters=recommend_module.RecommendFilters(sort_by="score"),
        )

        with Session(self.engine) as session, patch.object(
            recommend_module,
            "fetch_all_bilibili_search_videos",
            return_value=search_result,
        ) as fetch_mock, patch.object(
            recommend_module,
            "get_optional_user_id",
            return_value=None,
        ):
            first = recommend_module.recommend(
                first_payload,
                credentials=None,
                session=session,
            )
            second = recommend_module.recommend(
                second_payload,
                credentials=None,
                session=session,
            )
            stored_count = len(
                session.exec(select(RecommendSearchVideo)).all()
            )

        fetch_mock.assert_called_once_with("Python 爬虫")
        self.assertEqual(stored_count, 25)
        self.assertEqual(first["total"], 25)
        self.assertEqual(len(first["recommendations"]), 20)
        self.assertTrue(first["has_more"])
        self.assertEqual(len(second["recommendations"]), 5)
        self.assertFalse(second["has_more"])

        all_results = (
            first["recommendations"] + second["recommendations"]
        )
        scores = [item["score"] for item in all_results]
        self.assertEqual(scores, sorted(scores, reverse=True))
        first_item = all_results[0]
        self.assertIn("published_at", first_item)
        self.assertNotIn("relevance_score", first_item)

        stored_first = next(
            item
            for item in all_results
            if item["bvid"] == "BV0000000001"
        )
        expected_popularity = (
            recommend_module.video_pipeline.calculate_popularity(
                100,
                10,
                1,
                1,
            )
        )
        expected_score = (
            0.4 * expected_popularity + 0.3 * 0.6 + 0.3 * 0.8
        )
        self.assertAlmostEqual(
            stored_first["score"],
            round(expected_score, 4),
        )

    def test_new_keyword_replaces_previous_table_rows(self):
        python_items = [build_item(1), build_item(2)]

        def fake_fetch(keyword):
            if keyword == "Python":
                return {"ok": True, "items": python_items}
            return {
                "ok": True,
                "items": [build_item(9, title="家常菜教程")],
            }

        with Session(self.engine) as session, patch.object(
            recommend_module,
            "fetch_all_bilibili_search_videos",
            side_effect=fake_fetch,
        ), patch.object(
            recommend_module,
            "get_optional_user_id",
            return_value=None,
        ):
            recommend_module.recommend(
                recommend_module.RecommendRequest(query="Python"),
                credentials=None,
                session=session,
            )
            response = recommend_module.recommend(
                recommend_module.RecommendRequest(query="家常菜"),
                credentials=None,
                session=session,
            )
            stored_keywords = {
                row.query_keyword
                for row in session.exec(select(RecommendSearchVideo)).all()
            }

        self.assertEqual(len(response["recommendations"]), 1)
        self.assertEqual(stored_keywords, {"家常菜"})

    def test_category_and_duration_filter_apply_before_pagination(self):
        cooking = build_item(2, title="家常菜做法", view_count=900)
        cooking.update(
            {
                "description": "美食烹饪",
                "partition_name": "美食",
                "tags": ["美食", "家常菜"],
            }
        )
        items = [build_item(1, view_count=500), cooking]
        payload = recommend_module.RecommendRequest(
            query="教程",
            category_id="programming",
            limit=20,
            filters=recommend_module.RecommendFilters(
                duration_min=0,
                duration_max=900,
                sort_by="view",
            ),
        )
        with Session(self.engine) as session, patch.object(
            recommend_module,
            "fetch_all_bilibili_search_videos",
            return_value={"ok": True, "items": items},
        ), patch.object(
            recommend_module,
            "get_optional_user_id",
            return_value=None,
        ):
            response = recommend_module.recommend(
                payload,
                credentials=None,
                session=session,
            )

        self.assertEqual(response["total"], 1)
        self.assertEqual(
            [item["bvid"] for item in response["recommendations"]],
            ["BV0000000001"],
        )

    def test_worker_output_parser_handles_unicode_line_separator(self):
        """大结果里包含 Unicode 行分隔符时仍能解析完整 JSON。"""
        payload = {
            "ok": True,
            "items": [{"bvid": "BV1demo", "title": "标题\u2028第二段"}],
        }
        stdout = (
            "普通日志\n"
            "CRAWLER_RESULT="
            + json.dumps(payload, ensure_ascii=False)
            + "\n"
        )
        parsed = parse_worker_output(stdout)
        self.assertEqual(parsed["items"][0]["title"], "标题\u2028第二段")

    def test_danmaku_filters_by_cid_and_sorts_time_or_weight(self):
        """弹幕默认按 CID 和时间升序，也可按权重降序并正确分页。"""
        rows = [
            Danmaku(id=1, bvid="BV1demo", cid=20, time_text="00:00:05", weight=1),
            Danmaku(id=2, bvid="BV1demo", cid=10, time_text="00:00:10", weight=8),
            Danmaku(id=3, bvid="BV1demo", cid=10, time_text="00:00:02", weight=2),
            Danmaku(id=4, bvid="BV1demo", cid=20, time_text="00:00:01", weight=9),
        ]
        with Session(self.engine) as session:
            session.add_all(rows)
            session.commit()

            time_first = recommend_module.get_video_danmaku(
                bvid="BV1demo",
                cursor=0,
                limit=2,
                cid=None,
                sort_by="time",
                session=session,
            )
            time_second = recommend_module.get_video_danmaku(
                bvid="BV1demo",
                cursor=2,
                limit=2,
                cid=None,
                sort_by="time",
                session=session,
            )
            weight_first = recommend_module.get_video_danmaku(
                bvid="BV1demo",
                cursor=0,
                limit=2,
                cid=None,
                sort_by="weight",
                session=session,
            )
            only_cid_20 = recommend_module.get_video_danmaku(
                bvid="BV1demo",
                cursor=0,
                limit=10,
                cid=20,
                sort_by="time",
                session=session,
            )

        self.assertEqual(time_first["cids"], [10, 20])
        self.assertEqual(
            [item["id"] for item in time_first["items"]],
            [3, 2],
        )
        self.assertEqual(time_first["next_cursor"], 2)
        self.assertEqual(
            [item["id"] for item in time_second["items"]],
            [4, 1],
        )
        self.assertEqual(
            [item["id"] for item in weight_first["items"]],
            [2, 3],
        )
        self.assertEqual(
            [item["id"] for item in only_cid_20["items"]],
            [4, 1],
        )

    def test_up_query_uses_crawler_result_and_persists_video_metadata(self):
        """UP 主查询返回采集器结果，同时写入视频、UP 主和标签表。"""
        crawler_result = {
            "ok": True,
            "mid": 123456,
            "up_name": "测试老师",
            "face_url": "https://example.com/face.jpg",
            "follower_count": 888,
            "total": 2,
            "videos": [
                {
                    "bvid": "BV1up0000001",
                    "title": "Python 第一课",
                    "description": "课程简介",
                    "published_at": "2026-01-01T10:00:00+08:00",
                    "author": "测试老师",
                    "mid": 123456,
                    "partition": "计算机技术",
                    "tags": "Python,基础",
                    "duration_seconds": 600,
                    "cover_url": "https://example.com/1.jpg",
                    "like": 10,
                    "comment_count": 2,
                    "favorite_count": 3,
                    "share_count": 1,
                    "author_follower_count": 888,
                    "play_count": 50,
                    "danmaku_count": 1,
                    "up_face": "https://example.com/face.jpg",
                },
                {
                    "bvid": "BV1up0000002",
                    "title": "Python 第二课",
                    "description": "",
                    "published_at": "2026-02-01T10:00:00+08:00",
                    "author": "测试老师",
                    "mid": 123456,
                    "partition": "计算机技术",
                    "tags": "Python",
                    "duration_seconds": 700,
                    "cover_url": "https://example.com/2.jpg",
                    "like": 20,
                    "comment_count": 3,
                    "favorite_count": 4,
                    "share_count": 2,
                    "author_follower_count": 888,
                    "play_count": 100,
                    "danmaku_count": 2,
                    "up_face": "https://example.com/face.jpg",
                },
            ],
        }
        with Session(self.engine) as session, patch.object(
            recommend_module,
            "fetch_up_videos",
            return_value=crawler_result,
        ) as fetch_mock:
            response = recommend_module.list_up_videos(
                mid=123456,
                session=session,
            )
            stored_up = session.get(UpInfo, 123456)
            stored_video = session.get(Video, "BV1up0000002")
            stored_tags = session.exec(
                select(VideoTag).where(VideoTag.bvid == "BV1up0000002")
            ).all()

        fetch_mock.assert_called_once_with(123456)
        self.assertEqual(response["up_name"], "测试老师")
        self.assertEqual(response["face_url"], "https://example.com/face.jpg")
        self.assertEqual(response["follower_count"], 888)
        self.assertEqual(
            [item["bvid"] for item in response["videos"]],
            ["BV1up0000002", "BV1up0000001"],
        )
        self.assertEqual(stored_up.up_name, "测试老师")
        self.assertEqual(stored_video.title, "Python 第二课")
        self.assertEqual([tag.tag for tag in stored_tags], ["Python"])


if __name__ == "__main__":
    unittest.main()
