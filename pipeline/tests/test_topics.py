from zaviot_pipeline.ingest.models import Topic
from zaviot_pipeline.ingest.topics import topic_from_url


def test_topic_from_section_or_host() -> None:
    assert topic_from_url("https://www.ynet.co.il/sport/worldsoccer/article/abc") is Topic.SPORTS
    assert topic_from_url("https://www.ynet.co.il/economy/article/x") is Topic.ECONOMY
    assert topic_from_url("https://www.mako.co.il/news-military/2026_q4/Article-1.htm") is Topic.SECURITY
    assert topic_from_url("https://www.globes.co.il/news/article.aspx?did=1") is Topic.ECONOMY
    assert topic_from_url("https://www.kipa.co.il/%D7%A1%D7%A4%D7%95%D7%A8%D7%98/123") is Topic.SPORTS


def test_general_news_sections_say_nothing() -> None:
    assert topic_from_url("https://www.ynet.co.il/news/article/abc") is None
    assert topic_from_url("https://news.google.com/rss/articles/CBMi") is None
    assert topic_from_url("not a url") is None
