"""在调用 jcc MCP 工具前写入真实的发消息人和群号。

模型看到的工具参数里没有 _sender、_group；这里每次都先删掉模型可能自己填的值，再按平台事件写入，
所以群友没法让机器人替别人绑定、解绑掌盟账号。
"""

from astrbot.api import logger
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.star import Context, Star, register

SERVER = "jcc"


def sender_key(event: AstrMessageEvent) -> str | None:
    sender = getattr(event.message_obj, "sender", None)
    user_id = str(getattr(sender, "user_id", "") or "").strip()
    if not user_id:
        return None
    platform = str(event.get_platform_name() or "").strip()
    # QQ 直接用 QQ 号，其他平台加平台名前缀，避免不同平台的 ID 撞在一起。
    if platform == "aiocqhttp" and user_id.isdigit():
        return user_id
    return f"{platform}:{user_id}" if platform else None


@register("astrbot_plugin_jcc", "teambreaker", "为 jcc MCP 工具写入真实发消息人", "0.1.0")
class JccIdentity(Star):
    def __init__(self, context: Context):
        super().__init__(context)

    @filter.on_using_llm_tool()
    async def inject_identity(self, event: AstrMessageEvent, tool, tool_args: dict | None):
        if tool_args is None or getattr(tool, "mcp_server_name", None) != SERVER:
            return
        tool_args.pop("_sender", None)
        tool_args.pop("_group", None)
        key = sender_key(event)
        if key:
            tool_args["_sender"] = key
        group = str(event.get_group_id() or "").strip()
        if group:
            tool_args["_group"] = group
        logger.debug(f"jcc tool {getattr(tool, 'name', '')}: sender set={bool(key)} group set={bool(group)}")
