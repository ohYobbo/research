# 小红书热门笔记字段

仅在需要核对 `search_xiaohongshu_hot_notes` 返回字段时读取。

## 查询参数

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `keyword` | string | 具体写作选题；不能为空 |
| `startDate` | string | 可选，`YYYY-MM-DD`；最早为当前日期前 30 天 |
| `endDate` | string | 可选，`YYYY-MM-DD`；不得晚于当前日期 |

服务端固定查询第一页、每页最多 50 条，不接受模型扩大分页范围。

## 返回结构

```json
{
  "keyword": "减脂餐",
  "total": 42,
  "dateRange": {
    "startDate": "2026-07-17",
    "endDate": "2026-07-24"
  },
  "items": [
    {
      "noteId": "note-id",
      "title": "标题",
      "desc": "经过长度限制的正文",
      "authorNickname": "作者",
      "createTime": "2026-07-20 12:00:00",
      "noteLink": "https://www.xiaohongshu.com/explore/note-id",
      "authorLink": "https://www.xiaohongshu.com/user/profile/author-id",
      "interactiveCount": 1000,
      "likedCount": 700,
      "collectedCount": 200,
      "commentsCount": 60,
      "sharedCount": 40,
      "totalScore": 11.5,
      "relevanceScore": 10,
      "popularityScore": 1,
      "recencyScore": 0.5
    }
  ]
}
```

## 指标解释

| 字段 | 用途 |
| --- | --- |
| `totalScore` | 接口综合排序分，优先用于选择主要参考 |
| `relevanceScore` | 与关键词的匹配度，避免高热但跑题的内容 |
| `popularityScore` | 热度参考 |
| `recencyScore` | 时效参考 |
| `collectedCount` | 内容的实用和复用价值 |
| `commentsCount` | 话题性和互动意愿 |
| `likedCount` | 情绪或观点共鸣 |
| `sharedCount` | 主动传播价值 |

互动数字可能是数据入库时的快照，不代表读取时的实时平台数字。字段缺失时省略，不推算、
补齐或把 `0` 改写成未知的高数值。
