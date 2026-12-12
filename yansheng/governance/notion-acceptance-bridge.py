"""One synchronization pass for the configured Notion acceptance workspace."""
import hashlib
import json
import os
import sqlite3
import sys
import uuid
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def api(url, token, body=None, method=None, notion=False):
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    if notion:
        headers["Notion-Version"] = "2025-09-03"
    req = Request(url, headers=headers, method=method, data=None if body is None else json.dumps(body).encode())
    with build_opener(NoRedirect).open(req, timeout=15) as reply:
        return json.load(reply)


def field(page, key):
    prop = page["properties"][key]
    kind = prop["type"]
    value = prop[kind]
    if kind in {"title", "rich_text"}:
        return "".join(fragment["plain_text"] for fragment in value)
    if kind == "unique_id":
        return (str(value["prefix"]) + "-" if value.get("prefix") else "") + str(value["number"])
    if kind in {"select", "status"}:
        return value["name"] if value else ""
    if kind == "number":
        return value
    raise ValueError("不支持的 Notion 字段类型")


def text_field(page, key):
    value = field(page, key)
    if not isinstance(value, str):
        raise ValueError("业务任务编号和状态须为文本")
    value = value.strip()
    if "\0" in value or len(value.encode("utf-16-le")) // 2 > 180:
        raise ValueError("业务任务编号或状态超过接口限制")
    return value


def source_events(config, token):
    source = str(uuid.UUID(config["data_source_id"]))
    base = "https://api.notion.com/v1"
    keys = [config[name] for name in ("task_id_property", "business_state_property", "version_property", "progress_property")]
    if len(set(keys)) != 4 or not all(isinstance(k, str) and k.strip() for k in keys):
        raise ValueError("四个属性必须独立配置")
    task_key, state_key, version_key, progress_key = keys
    pages = {}
    cursor = None
    seen_cursors = set()
    while True:
        query = {"page_size": 100}
        if cursor:
            query["start_cursor"] = cursor
        batch = api(f"{base}/data_sources/{source}/query", token, query, notion=True)
        for page in batch["results"]:
            if page.get("archived") or page.get("in_trash"):
                continue
            task = text_field(page, task_key)
            if not task:
                continue
            if task in pages:
                raise ValueError("测试数据源有重复业务任务编号")
            pages[task] = page
        if not batch["has_more"]:
            break
        cursor = batch["next_cursor"]
        if not isinstance(cursor, str) or not cursor or cursor in seen_cursors:
            raise ValueError("Notion 分页游标缺失或重复")
        seen_cursors.add(cursor)

    events = []
    for task, page in pages.items():
        state, version = text_field(page, state_key), field(page, version_key)
        if not state or type(version) not in (float, int) or not 0 < version < 2147483648 or version != int(version):
            raise ValueError("业务状态或来源版本缺失")
        if page["properties"][progress_key]["type"] != "rich_text":
            raise ValueError("流程进度专栏须为富文本")
        event_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"notion:{source}:{page['id']}:{int(version)}"))
        event = {"event_id":event_id, "schema_version":"1.0", "producer":"notion",
                 "event_type":"business_task.state_observed","business_task_id":task,
                 "aggregate_version":int(version),"idempotency_key":event_id, "payload":{"business_state":state}}
        events.append(event)
    return source, pages, events


def cycle(config, ledger, token, bridge_token):
    port = int(config["local_api_port"])
    if not 1 <= port <= 65535:
        raise ValueError("本地端口无效")
    bridge = f"http://127.0.0.1:{port}/api/v1/torchling/business-sync"
    source, pages, events = source_events(config, token)
    task_key, progress_key = config["task_id_property"], config["progress_property"]
    for event in events:
        event_id = event["event_id"]
        state = event["payload"]["business_state"]
        task = event["business_task_id"]
        if ledger.execute("SELECT 1 FROM observed WHERE event=? AND state=? AND task=?", (event_id,state,task)).fetchone():
            continue
        api(bridge, bridge_token, {"action":"observe","event":event})
        ledger.execute("INSERT OR REPLACE INTO observed VALUES (?,?,?)", (event_id,state,task))

    delivery = api(bridge, bridge_token, {"action":"claim"})["delivery"]
    if not delivery:
        return
    event = delivery["event"]
    task, eid = event["business_task_id"], event["event_id"]
    if task not in pages:
        raise ValueError("目标任务未在专用数据源中找到，保留待重投")
    page_id = str(uuid.UUID(pages[task]["id"]))
    endpoint = f"https://api.notion.com/v1/pages/{page_id}"
    page = api(endpoint, token, notion=True)
    if text_field(page, task_key) != task or page.get("in_trash") or page.get("archived") or str(uuid.UUID(page["parent"]["data_source_id"])) != source:
        raise ValueError("目标页面归属已变更")
    if page["properties"][progress_key]["type"] != "rich_text":
        raise ValueError("流程进度专栏须为富文本")
    hint = event["payload"].get("artifact_id")
    text = f"流程 {event['workflow_instance_id']} · {event['event_type']} · 序号 {event['aggregate_version']}\n事件 {eid}"
    if hint:
        text += f"\n成果 {hint}"
    current = field(page, progress_key)
    previous = ledger.execute("SELECT value FROM projections WHERE page=?", (page_id,)).fetchone()
    if not ledger.execute("SELECT 1 FROM received WHERE event=?", (eid,)).fetchone():
        if current != text:
            if current != (previous[0] if previous else ""):
                raise ValueError("流程专栏已被其他人修改，需人工核对后重放")
            api(endpoint, token, {"properties":{progress_key:{"rich_text":[{"text":{"content":text}}]}}}, "PATCH", notion=True)
        ledger.execute("INSERT OR REPLACE INTO projections VALUES (?,?)", (page_id,text))
        ledger.execute("INSERT INTO received VALUES (?)", (eid,))
    ledger.commit()
    api(bridge, bridge_token, {"action":"ack", "event_id":eid,"lease":delivery["lease"]})


def main():
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config")
    parser.add_argument("--inspect-source", action="store_true", help="只读核对数据源中的编号、版本及字段，输出条数")
    args = parser.parse_args()
    with open(args.config, encoding="utf-8-sig") as handle:
        config = json.load(handle)
    token = os.environ["TORCHLING_NOTION_TOKEN"]
    if args.inspect_source:
        _, _, events = source_events(config, token)
        print(f"数据源中已核对 {len(events)} 条业务任务。")
        return
    bridge_token = os.environ["TORCHLING_SYNC_BRIDGE_TOKEN"]
    with sqlite3.connect(config["ledger_path"], timeout=2) as db:
        db.executescript("CREATE TABLE IF NOT EXISTS observed(event TEXT PRIMARY KEY,state TEXT,task TEXT);"
                         "CREATE TABLE IF NOT EXISTS projections(page TEXT PRIMARY KEY,value TEXT);"
                         "CREATE TABLE IF NOT EXISTS received(event TEXT PRIMARY KEY);"
                         "CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY CHECK(id=1),fingerprint TEXT NOT NULL);")
        db.execute("BEGIN IMMEDIATE")
        identity = json.dumps({k:v for k,v in config.items() if k!="ledger_path"},sort_keys=True)
        fp = hashlib.sha256(identity.encode()).hexdigest()
        db.execute("INSERT OR IGNORE INTO binding VALUES (1,?)",(fp,))
        if db.execute("SELECT fingerprint FROM binding WHERE id=1").fetchone()[0] != fp:
            raise ValueError("同步账本属于另一套配置")
        cycle(config, db, token, bridge_token)


if __name__ == "__main__":
    try:
        main()
    except HTTPError as err:
        sys.exit(f"同步未完成，HTTP {err.code}。事件保留待处理。")
    except (ValueError, KeyError, OSError, sqlite3.Error) as err:
        sys.exit(f"同步未完成，请检查字段映射、权限及账本。{type(err).__name__}")
