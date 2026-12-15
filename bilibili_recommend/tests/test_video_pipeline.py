"""单视频按需采集、入库和分析流程测试。"""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sqlmodel import Session, SQLModel, create_engine, select


REPO_DIR = Path(__file__).resolve().parents[1]
AUTH_DIR = REPO_DIR / "auth"
if str(AUTH_DIR) not in sys.path:
    sys.path.insert(0, str(AUTH_DIR))
if str(REPO_DIR) not in sys.path:
    sys.path.insert(0, str(REPO_DIR))

import video_pipeline  # noqa: E402
from bilibili_crawler import (  # noqa: E402
    BilibiliCrawlCancelled,
    cancel_worker,
    reset_cancel_token,
    video_cancel_key,
)
from models import (  # noqa: E402
    Comment,
    Danmaku,
    Subtitle,
    Video,
    VideoCategory,
    VideoScore,
    VideoText,
)


class VideoPipelineTests(unittest.TestCase):
    """验证首次补齐、缓存命中、单项刷新和分析失效重算。"""

    def setUp(self):
        """创建临时爬虫输出文件和独立的内存数据库。"""
        self.bvid = "BV1Test12345"
        self.temp_dir = tempfile.TemporaryDirectory()
        self.folder = Path(self.temp_dir.name)
        self.engine = create_engine("sqlite://")
        SQLModel.metadata.create_all(self.engine)
        self._write_fixture_files()

    def tearDown(self):
        """释放临时目录。"""
        self.engine.dispose()
        self.temp_dir.cleanup()

    def _write_fixture_files(self):
        """写入测试需要的最小视频、评论、弹幕和字幕文件。"""
        info = {
            "bvid": self.bvid,
            "mid": 100,
            "title": "Python 爬虫教程",
            "description": "讲解函数和爬虫基础",
            "cover_url": "",
            "published_at": "2026-01-01T00:00:00+08:00",
            "duration_seconds": 600,
            "tid": 122,
            "partition": "计算机技术",
            "up_name": "测试老师",
            "up_face": "",
            "up_follower_count": 1000,
            "view": 1000,
            "like": 100,
            "coin": 10,
            "favorite": 20,
            "share": 5,
            "reply": 1,
            "danmaku": 1,
        }
        self.info_path = self.folder / "video_info.json"
        self.info_path.write_text(
            json.dumps(info, ensure_ascii=False),
            encoding="utf-8",
        )

        self.comments_path = self.folder / f"comments_{self.bvid}.csv"
        self.comments_path.write_text(
            "rpid,mid,user_name,user_level,sex,vip,message,ctime_text,"
            "like,reply_count,state,ip_location,image_urls\n"
            "101,200,测试用户,3,男,0,函数讲得很清楚,"
            "2026-01-02 10:00:00,2,0,0,上海,\n",
            encoding="utf-8-sig",
        )

        self.danmaku_path = self.folder / "danmaku_测试.csv"
        self.danmaku_path.write_text(
            "弹幕id,分P CID,出现时间,权重,内容,哈希,发送时间,弹幕池\n"
            "201,1,00:00:10,1,讲得好,abc,2026-01-02 10:00:00,0\n",
            encoding="utf-8-sig",
        )

        self.subtitle_path = (
            self.folder / f"subtitle_{self.bvid}_p1_ai-zh.json"
        )
        subtitle = {
            "bvid": self.bvid,
            "cid": 1,
            "page": 1,
            "part": "第一集",
            "language": "ai-zh",
            "language_name": "中文（自动生成）",
            "subtitle": {
                "body": [
                    {
                        "from": 0,
                        "to": 2,
                        "content": "Python 函数讲解",
                    }
                ]
            },
        }
        self.subtitle_path.write_text(
            json.dumps(subtitle, ensure_ascii=False),
            encoding="utf-8",
        )

    def _fake_crawl(self, calls, bvid, parts):
        """根据请求的数据类别返回刚写入的临时文件。"""
        calls.append(list(parts))
        data = {"info": {"path": str(self.info_path)}}
        if "comments" in parts:
            data["comments"] = {"paths": [str(self.comments_path)]}
        if "danmaku" in parts:
            data["danmaku"] = {
                "paths": [str(self.danmaku_path)],
                "saved": 1,
            }
        if "subtitles" in parts:
            data["subtitles"] = {"paths": [str(self.subtitle_path)]}
        return {
            "ok": True,
            "bvid": bvid,
            "video_dir": str(self.folder),
            "parts": data,
            "errors": [],
        }

    def test_full_video_crawls_once_then_reads_cache(self):
        """首次 full 自动采集分析，再次调用不再触发爬虫。"""
        calls = []
        fake = lambda bvid, parts: self._fake_crawl(calls, bvid, parts)
        with patch.object(video_pipeline, "crawl_video", side_effect=fake), patch.object(
            video_pipeline.embedding_builder,
            "build_bvid",
            return_value=None,
        ):
            with Session(self.engine) as session:
                first = video_pipeline.get_full_video(self.bvid, session)
                second = video_pipeline.get_full_video(self.bvid, session)

        self.assertEqual(
            first["crawled"],
            ["info", "comments", "danmaku", "subtitles", "analysis"],
        )
        self.assertEqual(first["video"]["title"], "Python 爬虫教程")
        self.assertEqual(first["comments"]["total"], 1)
        self.assertEqual(first["danmaku"]["total"], 1)
        self.assertEqual(first["subtitles"]["total"], 1)
        self.assertIsNotNone(first["analysis"])
        self.assertEqual(second["crawled"], [])
        self.assertEqual(calls, [["info", "comments", "danmaku", "subtitles"]])

    def test_refresh_comments_upserts_and_recomputes_analysis(self):
        """单项刷新按主键更新评论，不删除已有其他记录，并更新分析结果。"""
        calls = []
        fake = lambda bvid, parts: self._fake_crawl(calls, bvid, parts)
        with patch.object(video_pipeline, "crawl_video", side_effect=fake), patch.object(
            video_pipeline.embedding_builder,
            "build_bvid",
            return_value=None,
        ):
            with Session(self.engine) as session:
                video_pipeline.get_full_video(self.bvid, session)
                old_comment = session.get(Comment, 101)
                old_comment.message = "需要被更新的旧内容"
                session.add(
                    Comment(
                        rpid=999,
                        bvid=self.bvid,
                        message="需要保留的其他记录",
                    )
                )
                session.commit()

                persisted = video_pipeline.crawl_single_part(
                    self.bvid,
                    "comments",
                    session,
                )
                comments = session.exec(
                    select(Comment).where(Comment.bvid == self.bvid)
                ).all()
                third = video_pipeline.get_full_video(self.bvid, session)

        self.assertEqual(persisted, ["comments"])
        comment_map = {row.rpid: row.message for row in comments}
        self.assertEqual(comment_map[101], "函数讲得很清楚")
        self.assertEqual(comment_map[999], "需要保留的其他记录")
        self.assertEqual(len(comments), 2)
        self.assertEqual(third["crawled"], [])
        self.assertEqual(
            calls,
            [
                ["info", "comments", "danmaku", "subtitles"],
                ["comments"],
            ],
        )

    def test_existing_video_with_all_zero_content_recrawls(self):
        """videos 已有记录但三类内容实际都为 0 时需要重新采集。"""
        calls = []
        fake = lambda bvid, parts: self._fake_crawl(calls, bvid, parts)
        with patch.object(video_pipeline, "crawl_video", side_effect=fake), patch.object(
            video_pipeline.embedding_builder,
            "build_bvid",
            return_value=None,
        ):
            with Session(self.engine) as session:
                video_pipeline.import_videos.import_video_info(
                    self.info_path,
                    session,
                )
                session.commit()
                result = video_pipeline.get_full_video(self.bvid, session)
                score = session.get(VideoScore, self.bvid)

        self.assertEqual(calls, [["info", "comments", "danmaku", "subtitles"]])
        self.assertEqual(
            result["crawled"],
            ["info", "comments", "danmaku", "subtitles", "analysis"],
        )
        self.assertEqual(result["comments"]["total"], 1)
        self.assertEqual(result["danmaku"]["total"], 1)
        self.assertEqual(result["subtitles"]["total"], 1)
        self.assertIsNotNone(score)

    def test_existing_video_with_any_content_does_not_recrawl(self):
        """只要字幕、弹幕、评论中有一类非空，已有视频就不重新采集。"""
        calls = []
        fake = lambda bvid, parts: self._fake_crawl(calls, bvid, parts)
        with patch.object(video_pipeline, "crawl_video", side_effect=fake), patch.object(
            video_pipeline.embedding_builder,
            "build_bvid",
            return_value=None,
        ):
            with Session(self.engine) as session:
                video_pipeline.import_videos.import_video_info(
                    self.info_path,
                    session,
                )
                video_pipeline.import_video_files.import_subtitle(
                    self.subtitle_path,
                    self.bvid,
                    session,
                )
                session.commit()
                result = video_pipeline.get_full_video(self.bvid, session)

        self.assertEqual(calls, [])
        self.assertEqual(result["crawled"], ["analysis"])
        self.assertEqual(result["comments"]["total"], 0)
        self.assertEqual(result["danmaku"]["total"], 0)
        self.assertEqual(result["subtitles"]["total"], 1)

    def test_cancelled_full_rolls_back_raw_and_derived_rows(self):
        """取消发生在入库后时，本事务中写入的所有视频数据都应回滚。"""
        calls = []
        fake = lambda bvid, parts: self._fake_crawl(calls, bvid, parts)
        original_persist = video_pipeline.persist_crawl_result

        def persist_then_cancel(*args, **kwargs):
            kwargs["commit"] = False
            persisted = original_persist(*args, **kwargs)
            key = video_cancel_key(self.bvid)
            reset_cancel_token(key)
            cancel_worker(key)
            return persisted

        with patch.object(video_pipeline, "crawl_video", side_effect=fake), patch.object(
            video_pipeline,
            "persist_crawl_result",
            side_effect=persist_then_cancel,
        ):
            with self.assertRaises(BilibiliCrawlCancelled):
                with Session(self.engine) as session:
                    video_pipeline.get_full_video(self.bvid, session)

        with Session(self.engine) as session:
            self.assertIsNone(session.get(Video, self.bvid))
            for model in (Comment, Danmaku, Subtitle, VideoScore, VideoText, VideoCategory):
                self.assertEqual(
                    len(session.exec(select(model)).all()),
                    0,
                    model.__name__,
                )

    def test_invalid_bvid_is_rejected(self):
        """非法 BV 号在进入数据库或采集器前被拒绝。"""
        with self.assertRaises(video_pipeline.InvalidBvidError):
            video_pipeline.validate_bvid("bad-id")


if __name__ == "__main__":
    unittest.main()
