// Interface copy only. Server messages and user input are never translation keys.
export const english: Readonly<Record<string, string>> = {
  '跨平台任务群':'Cross-platform task groups', '新建任务群':'New task group', '创建任务群':'Create task group', '选择群成员':'Select members', '返回群列表':'Back to groups',
  'BotArk 桌面账号':'BotArk Desktop accounts', '在 BotArk Desktop 的 Mobile Sync 设置中复制一次性 botark://pair 链接并粘贴到这里。手机通过电脑端已登录的原生适配器收发消息；此处不会要求平台密码或 API Key。':'Copy the one-time botark://pair link from Mobile Sync in BotArk Desktop and paste it here. The phone uses the desktop’s signed-in native adapters; it never asks for platform passwords or API keys.', 'BotArk 配对链接':'BotArk pairing link', '连接 BotArk Desktop':'Connect BotArk Desktop', '正在安全配对…':'Pairing securely…', '解除 BotArk 配对':'Unpair BotArk', '已同步部门与智能体':'Synced departments and agents', 'BotArk 实时消息格式无效。':'Invalid BotArk live message.', 'BotArk 桌面连接中断；正在重连。':'BotArk desktop connection lost; reconnecting.', 'BotArk 主机地址协议无效。':'Invalid BotArk host protocol.', '这不是 BotArk Desktop 配对链接。':'This is not a BotArk Desktop pairing link.', '配对链接缺少主机、端口或一次性配对凭据。':'Pairing link is missing a host, port, or one-time pairing credential.', '桌面指纹与配对链接不一致，请在 BotArk Desktop 核对后重试。':'Desktop fingerprint does not match the pairing link. Verify it in BotArk Desktop and retry.', '无法连接 BotArk Desktop。':'Could not connect to BotArk Desktop.', '已配对桌面端':'Desktop paired', '选择一个已同步智能体查看原生会话与实时消息。':'Select a synced agent to view its native conversation and live messages.', '选择协作群或智能体查看原生会话与实时消息。':'Select a collaboration group or agent to view native conversations and live messages.', '发送到原生会话':'Send to native conversation', '创建协作群':'Create collaboration group', '协作群名称':'Group name', '例如：产品评审组':'e.g. Product Review', '桌面组织分组':'Desktop departments', 'BotArk 原生协作群':'BotArk native collaboration', '{0} 个跨平台智能体':'{0} cross-platform agents', '等待回复超时或成员不可用':'reply timed out or member unavailable', '主持人总结':'Moderator summary',
  '手机部门':'Mobile departments', '新部门名称':'New department name', '例如：研究组':'e.g. Research', '创建部门':'Create department', '未分配部门':'No department', '移出部门':'Remove from department', '主持总结仍在原生会话中运行，暂未收到结果。':'The moderator is still working in its native session; no summary has arrived yet.', '编辑协作群':'Edit collaboration group', '保存协作群':'Save collaboration group', '取消编辑':'Cancel editing', '编辑':'Edit', '删除':'Delete',
  '部门管理':'Departments', '管理智能体':'Manage agents', '部门重命名失败，请重试。':'Could not rename department. Try again.', '部门删除失败，请重试。':'Could not delete department. Try again.', '部门分配失败，请重试。':'Could not assign the agent. Try again.', '部门列表读取失败，请重试。':'Could not load departments. Try again.', '部门保存失败，请重试。':'Could not save department. Try again.', '重命名部门':'Rename department', '保存部门名称':'Save department name', '删除部门':'Delete department', '分配智能体':'Assign agents', '创建部门并分配智能体。部门会显示在主会话列表中，可在那里折叠或展开。':'Create departments and assign agents. Departments appear in the main conversation list, where you can collapse or expand them.', '删除部门后，所属智能体将移至最近。':'Agents in this department will move to Recent when the department is deleted.', '还没有可分配的智能体。':'There are no agents to assign yet.', '{0} 个智能体':'{0} agents',
  '配对链接格式无效。':'Invalid pairing link format.', '协作群成员或主持智能体已失效，请检查群组设置。':'A group member or moderator is no longer available. Check the group settings.', '目前尚未收到成员回复。':'No member replies have arrived yet.', '已收到所有成员回复。':'All member replies have arrived.', '主持人':'Moderator', '长按已选成员可指定主持智能体；未指定时使用首位成员。':'Long-press a selected member to make it the moderator. The first member is used by default.', '{0} 个成员':'{0} members', '协作进度':'Collaboration progress', '已收到':'Received', '等待回复':'Waiting for reply', '派发失败':'Dispatch failed', '主持总结失败':'Moderator summary failed', '主持智能体':'Moderator agent', '正在等待成员并汇总…':'Waiting for members and preparing a summary…', '部门 / 分组':'Department / group', '保存部门':'Save department', '留空表示最近':'Leave blank to use Recent', '外部账号':'External accounts', '连接 Cue 或 Muse 账号并设置列表头像。':'Connect a Cue or Muse account and choose its list avatar.', '账号 Bot 名称':'Account bot name', '输入新部门，或填写已有部门名称':'Enter a new or existing department name', '平台账号':'Platform account', '选择列表名称和头像。账号授权方式取决于 Cue / Muse 官方支持的登录流程。':'Choose a list name and avatar. Account authorization depends on the login flow supported by Cue or Muse.', '添加账号 Bot':'Add account bot', 'Muse / Cue / 其他平台':'Muse / Cue / other platforms', '协作会话':'Collaboration chat', '智能体已创建，但部门设置未保存。请稍后在智能体设置中重试。':'The agent was created, but its department could not be saved. Retry in agent settings.',
  '选择已有的专用 Codex 会话':'Choose a dedicated existing Codex chat', '移除 Codex':'Remove Codex', '请先连接至少一个 Cue 或 Muse 账号。':'First connect at least one Cue or Muse account.',
  '群消息':'Group message', '发送群消息':'Send group message', '分配任务':'Assign task', '任务内容':'Task description', '任务结果':'Task result', '消息或任务':'Message or task', '取回 Codex 结果':'Retrieve Codex result',
  '已入队，等待回交':'Queued, awaiting result', '已提交到 Codex':'Sent to Codex', '提交未确认，请勿重发':'Submission uncertain; do not resend', '已回交':'Result received', '执行未完成':'Did not complete', '已解绑':'Unlinked',
  '仅在确认创建后保存群组。打开群组不会启动任何成员。':'Groups are saved only when you choose Create. Opening a group never starts a member.',
  '群消息发给已连接的 Cue / Muse。只有点名分配的任务会提交到 Codex；回交的结果对群成员可见。':'Group messages go to connected Cue / Muse accounts. Codex only receives tasks you assign to it. Returned results are shared with group members.',
  '尚未找到此任务的最终回复，请到所选 Codex 会话核对。':'No final answer could be matched to this task. Check the selected Codex chat.',
  "Cue / Muse 账号": "Cue / Muse accounts",
  "Cue Agent 直连": "Direct Cue Agent access",
  "验证并连接": "Verify and connect",
  "正在验证…": "Verifying…",
  "断开账号": "Disconnect account",
  "Cue Agents": "Cue agents",
  "Cue 账号接入": "Cue account connection",
  "iOS 不在手机上收集 Cue 密码或 Manus API Key。请在 BotArk Desktop 登录 Cue，再通过安全配对同步原生智能体、会话与实时消息。": "iOS does not collect Cue passwords or Manus API keys on the phone. Sign in to Cue in BotArk Desktop, then securely pair to sync native agents, conversations, and live messages.",
  "打开 BotArk 桌面连接": "Open BotArk desktop connection",
  "BotArk Desktop 尚未同步 Cue 智能体。请先在桌面端登录 Cue，再刷新移动同步。": "BotArk Desktop has not synced any Cue agents. Sign in to Cue on desktop, then refresh Mobile Sync.",
  "正在回复…": "Replying…",
  "Cue 手机账号": "Cue account on iPhone",
  "在此 iPhone 上直接登录 Cue 账号，然后将原生 Agent 加入聊天列表。": "Sign in to your Cue account on this iPhone, then add native agents to the chat list.",
  "在此手机登录 Cue": "Sign in to Cue on this phone",
  "在此 iPhone 内通过 Cue 官方登录页授权。登录 Cookie 保存在本机 iOS Keychain 和 WebView 网站存储中，仅供本机直连 Cue 使用，不发送给 Hermes 服务或桌面端。": "Authorize through Cue's official sign-in page on this iPhone. Login cookies are stored in this device's iOS Keychain and WebView website store for direct Cue access only; they are not sent to Hermes or desktop.",
  "已连接": "Connected",
  "{0} 个 Cue Agent": "{0} Cue agents",
  "切换 / 退出 Cue 账号": "Switch / sign out of Cue",
  "退出 Cue 账号": "Sign out of Cue",
  "绑定另一个 Cue 账号为新 Bot": "Link another Cue account as a new bot",
  "绑定另一个 Muse 账号为新 Bot": "Link another Muse account as a new bot",
  "检查账号并同步": "Check account and sync",
  "Cue 登录账号在保存前后不一致。为防止串号，请重新登录后重试。": "The Cue identity changed while the account was being saved. Sign in again to prevent accounts from being mixed up.",
  "Muse 登录账号在保存前后不一致。为防止串号，请重新登录后重试。": "The Muse identity changed while the account was being saved. Sign in again to prevent accounts from being mixed up.",
  "正在检查 Cue 账号…": "Checking Cue account…",
  "正在打开 Cue 官方登录页…": "Opening Cue official sign-in…",
  "真实 Cue 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。": "Real Cue sign-in requires the native iOS WebView. Continue in the iPhone app.",
  "Cue 账号 Agent": "Cue account agents",
  "原生会话": "Native conversation",
  "尚无原生会话，暂不可绑定": "No native conversation yet; cannot link this agent",
  "会话不可用，无法重新加入": "Conversation unavailable; cannot rejoin",
  "未返回原生会话 ID": "No native conversation ID returned",
  "Cue 账号额度": "Cue account quota",
  "已用": "Used",
  "剩余": "Remaining",
  "周额度剩余": "Weekly remaining",
  "购买额度剩余": "Purchased credits remaining",
  "账号信息已读取，但无法写入 iOS 安全存储。": "Account data was read, but could not be saved to iOS secure storage.",
  "Cue 尚未确认登录。请完成登录后点“检查账号”。": "Cue has not confirmed sign-in. Finish signing in, then tap Check account.",
  "Cue 登录页加载失败，请检查网络后重试。": "Could not load Cue sign-in. Check your network and retry.",
  "主会话": "Main conversation",
  "发送消息": "Send message",
  "每个绑定对应你自己的一个外部 Bot。模型由 Cue 或 Muse 决定，Hermes 不会替换。": "Link one external bot per account. Cue and Muse use their own models; Hermes does not override them.",
  "账号备注": "Account label",
  "尚无 HTTPS 连接器地址。请在桥接主机配置 HERMES_BRIDGE_CONNECTOR_ORIGIN 后重新创建绑定。": "No HTTPS connector address is configured. Set HERMES_BRIDGE_CONNECTOR_ORIGIN on the bridge host and recreate the binding.",
  "连接后，此账号可与本主机的其他绑定和已开启跨空间通信的 Hermes 智能体互发消息。": "Once connected, this account can exchange messages with other bindings on this host and Hermes agents that allow cross-space communication.",
  "你": "You",
  "创建绑定": "Create binding",
  "在对应账号内添加自定义 API 连接器，导入下方 OpenAPI 地址，将绑定密钥存为 Bearer 凭据，然后执行 connectAccount。地址必须能从该账号通过 HTTPS 访问。": "In that account, add a custom API connector using the OpenAPI URL below, save the binding key as its Bearer credential, then run connectAccount. The account must be able to reach this HTTPS address.",
  "隐藏密钥": "Hide key",
  "显示绑定密钥": "Reveal binding key",
  "密钥仅本次可见。请勿发送到聊天中；遗失可解绑后重建。": "The key is shown only during setup. Never paste it into chat. If lost, unlink and create a new binding.",
  "已创建的绑定": "Your bindings",
  "等待账号连接": "Waiting for account connection",
  "发给此账号": "Message this account",
  "消息进入账号收件箱，由对应平台的连接器读取；入队不代表已回复。": "Messages wait in this account’s inbox until its connector reads them. Queued does not mean answered.",
  "解除绑定": "Unlink account",
  "该密钥立即失效，相关桥接消息将被删除。平台账号不受影响。": "This revokes the key and deletes its bridge mailbox messages. The provider account is unchanged.",
  "选择 Codex 会话": "Choose a Codex chat",
  "切换监督会话": "Switch supervised chat",
  "重新选择会话": "Choose another chat",
  "搜索项目或会话": "Search projects or chats",
  "历史会话暂未读取，请刷新重试。": "History is unavailable. Refresh to retry.",
  "加载更多以查看较早会话": "Load more to see older chats",
  "未找到匹配的会话": "No matching chats",
  "搜索当前已加载的会话，可继续加载更多。": "Searching loaded chats. Load more to search older chats.",
  "独立会话": "Standalone chats",
  "添加成员": "Add members",
  "{0} 未发言": "{0} stayed silent",
  "正在联系其他智能体": "Contacting another agent",
  "正在查看其他智能体": "Checking other agents",
  "正在管理智能体": "Managing agents",
  "服务器上的桥接服务版本过旧，请更新后重试。": "The bridge on the server is out of date. Update it and try again.",
  "设置未保存：{0}": "Setting not saved: {0}",
  "查看监督详情": "Supervision details",
  "打开 Codex 会话": "Open Codex chat",
  "选择一个 Codex 会话并告诉我完成标准，就能开始监督。": "Choose a Codex chat and tell me the completion criteria to start supervision.",
  "监督在电脑上持续运行，关闭手机也会继续。": "Supervision continues on your computer when you close the phone.",
  "告诉我需要监督的 Codex 会话和目标，我会持续跟进、自动续做并检查工作。": "Tell me which Codex chat to supervise and the goal. I will follow progress, continue interrupted work and check the results.",
  "Codex 监督": "Codex supervisor",
  "尚未开始": "Not started",
  "正在监督": "Watching",
  "等待自动重试": "Waiting to retry",
  "需要处理": "Needs attention",
  "正在确认消息送达": "Checking delivery",
  "已发送，等待 Codex": "Sent, awaiting Codex",
  "电脑连接中断": "Computer disconnected",
  "目标已完成": "Goal complete",
  "已关闭": "Off",
  "等待分析": "Awaiting review",
  "正在分析": "Reviewing",
  "分析已更新": "Review updated",
  "分析暂不可用": "Review unavailable",
  "无法读取监督状态。": "Could not read supervision status.",
  "无法更新监督任务。": "Could not update supervision.",
  "连接 Hermes 后，选择电脑上正在使用的 Codex 会话。": "Connect to Hermes, then choose the Codex chat running on your computer.",
  "监督模型": "Review model",
  "完成": "Done",
  "刷新监督状态": "Refresh supervision",
  "让工作持续进行": "Keep the work moving",
  "临时 429 或连接错误会自动等待并续做；监督任务在电脑上运行，关闭手机也会继续。": "Temporary 429 and connection failures are retried automatically. Supervision runs on the computer and continues when you close the phone.",
  "尚未选择会话": "No chat selected",
  "自动续做次数：{0}": "Automatic continuations: {0}",
  "下次重试：{0}": "Next retry: {0}",
  "发送回执丢失，正在核对原会话中的消息，避免重复续做。": "The delivery receipt was lost. Checking the original chat before sending again.",
  "请检查 Codex 的授权、额度、人工审批或手动停止状态。": "Check Codex authentication, quota, pending approvals, or a manual stop.",
  "暂停监督": "Pause supervision",
  "监督哪个 Codex 会话": "Codex chat to supervise",
  "正在运行": "Running",
  "已有会话": "Existing chat",
  "已选择": "Selected",
  "未读取到 Codex 会话，请启动电脑上的连接服务并刷新。": "No Codex chats loaded. Start the companion on your computer and refresh.",
  "目标与监督指令": "Goal and supervision instructions",
  "说明任务完成标准、要检查的问题和允许自动纠正的范围。": "Describe the completion criteria, what to watch for, and the scope of automatic corrections.",
  "分析与自动纠偏": "Review and automatic guidance",
  "使用所选 Hermes 智能体的模型分析证据；建议充分可靠时自动发送，临时网络续做不依赖模型。": "The chosen Hermes agent reviews the evidence. Well-supported guidance is sent automatically; network recovery works independently.",
  "监督智能体": "Review agent",
  "保存中…": "Saving...",
  "保存监督设置": "Save supervision settings",
  "开始监督": "Start supervision",
  "开始后，可自动向选定会话发送续做和纠偏指令，无需逐次确认。": "Once started, continuation and guidance can be sent to the selected chat without asking each time.",
  "分析与建议": "Analysis and advice",
  "最近动作": "Recent actions",
  "有新内容": "New content",
  "读取会话内容中": "Loading chat",
  "输入消息，直接发送到 Codex": "Type a message to send to Codex",
  "刷新 Codex 会话内容": "Refresh Codex conversation",
  "查看并控制这个 Codex 会话": "View and control this Codex chat",
  "发送中": "Sending",
  "消息可能已经送达，请刷新确认，不要重复发送。": "The message may have been delivered. Refresh to confirm before sending again.",
  "无法发送到 Codex。": "Could not send to Codex.",
  "服务器状态": "Server status",
  "暂无数据": "No data",
  "读取中": "Loading",
  "请更新服务器桥接服务以查看状态。": "Update the server bridge to view status.",
  "刷新失败，以下为上次读取的数据。": "Refresh failed. Showing the last reading.",
  "无法读取服务器状态，请重试。": "Could not read server status. Try again.",
  "采样时间：{0}": "Sampled at {0}",
  "主机资源": "Host resources",
  "内存": "Memory",
  "磁盘": "Disk",
  "资源为桥接进程可见的主机数据；磁盘对应 Hermes 数据目录所在分区。": "Resources visible to the bridge process. Disk refers to the volume holding Hermes data.",
  "Hermes 网关": "Hermes gateway",
  "可访问": "Reachable",
  "无法读取": "Unavailable",
  "活跃智能体": "Active agents",
  "当前 Hermes 版本未提供网关统计。": "This Hermes version does not provide gateway statistics.",
  "无法读取 Hermes 网关统计，请检查服务和访问密钥。": "Cannot read gateway statistics. Check the service and access key.",
  "API 用量": "API usage",
  "请求数": "Requests",
  "消息数": "Messages",
  "响应耗时 P95": "Response time P95",
  "用量由网关按 UTC 当天统计，重启可能重置；不代表所有渠道的总消耗或账单。": "Gateway usage for the UTC day; it may reset on restart. This is not total usage across all channels or a bill.",
  "正在处理…": "Working…",
  "主智能体不能删除。": "The primary agent cannot be deleted.",
  "删除智能体": "Delete agent",
  "删除此智能体？": "Delete this agent?",
  "将移除该智能体及其会话，服务器会保留配置备份。其他智能体不受影响。": "This removes the agent and its conversations. The server keeps a configuration backup. Other agents are unaffected.",
  "将移除该演示智能体及其会话。": "This removes the demo agent and its conversations.",
  "已保存演示描述，重启后重置。": "Demo description saved until the app restarts.",
  "连接服务器后可保存。": "Connect to the server to save.",
  "聊天设置": "Chat settings",
  "Hermes 服务器": "Hermes server",
  "演示模式": "Demo mode",
  "我": "Me",
  "选择模型": "Choose model",
  "自动生成": "Auto",
  "生成中…": "Generating…",
  "添加标签": "Add a tag",
  "标签": "Tag",
  "新对话生效": "Applies to new chats",
  "高级": "Advanced",
  "上次错误": "Last error",
  "收起": "Hide",
  "无法连接服务器": "Can't reach the server",
  "这个智能体的用途": "What this agent is for",
  "查看定时任务": "View scheduled tasks",
  "任务与运行记录": "Tasks and run history",
  "权限": "Permissions",
  "允许跨空间智能体通信": "Allow cross-space agent communication",
  "管理它创建的智能体": "Manage agents it creates",
  "导出对话": "Export conversation",
  "清除对话": "Clear conversation",
  "无法导出，请重试。": "Could not export. Please try again.",
  "白天": "Light",
  "夜间": "Dark",
  "象牙金": "Ivory Gold",
  "暖象牙白 · 香槟金": "Warm ivory, champagne gold",
  "选择你喜欢的外观": "Make yourself at home",
  "让每一次对话都看得舒服。": "A comfortable look for every conversation.",
  "随 iPhone 外观自动切换": "Match your iPhone appearance",
  "当前为{0}模式": "Currently using {0} mode",
  "设置会保存在这台设备上，重新打开仍然生效。": "Your choice stays on this device, even after reopening the app.",
  "无法保存外观设置，请重新选择一次。": "Could not save your appearance. Please select it again.",
  "请先连接服务器。": "Connect to your server first.",
  "连接已改变，请重新选择模型。": "The connection changed. Please select the model again.",
  "无法读取服务器模型。": "Could not read the server models.",
  "模型未保存，请重试。": "The model was not saved. Please try again.",
  "模型选择无效，请从服务器模型列表重新选择。": "Invalid model choice. Select a model from the server list again.",
  "当前选择：{0}": "Selected: {0}",
  "跟随服务器": "Follow server",
  "服务器默认：{0}": "Server default: {0}",
  "暂未读取到": "Not available yet",
  "模型选择保存在服务器上，从下一条消息生效。Base URL 和 API Key 继续使用该智能体的服务器配置。": "Your choice is saved on the server and applies to the next message. The agent keeps using its server-side Base URL and API Key.",
  "刷新模型列表": "Refresh models",
  "已保存到服务器。": "Saved on the server.",
  "正在保存…": "Saving…",
  "服务器可用模型": "Available server models",
  "模型名称或 ID": "Model name or ID",
  "服务器提供商": "Server provider",
  "服务器未返回模型列表。自定义接口可以在下方填写准确的模型 ID。": "The server returned no model list. For a custom endpoint, enter the exact model ID below.",
  "自定义模型": "Custom model",
  "只填写你的 API 支持的模型 ID。选择其他提供商时，该提供商也需要在服务器上配置。": "Enter a model ID supported by your API. Other providers must also be configured on the server before use.",
  "提供商由服务器自动解析。": "The server will resolve the provider.",
  "模型 ID": "Model ID",
  "使用此模型": "Use this model",
  "连接服务器后，可为每个智能体选择模型。手机不需要填写模型 API Key。": "Connect to your server to select a model for each agent. You do not need to enter a model API Key on your phone.",
  "连接服务器": "Connect to server",
  "选择其他智能体": "Choose another agent",
  "智能体的模型": "Models by agent",
  "每个智能体分别选择模型。模型服务地址和密钥均由服务器管理。": "Choose a model for each agent. The server manages model endpoints and keys.",
  "从下一条消息生效，智能体的记忆保持不变。": "Applies to the next message. The agent's memory stays intact.",
  "演示模型": "Demo model",
  "你的 Hermes 服务器": "Your Hermes server",
  "按智能体选择": "Choose per agent",
  "请先连接": "Connect first",
  "尚未连接服务器": "No server connected",
  "无需 Mac。桥接服务安装在运行 Hermes 的 Linux 服务器上。这里填写桥接服务地址，不是模型的 Base URL；配对码也不是模型的 API Key。": "No Mac is needed. Install the bridge on the Linux server running Hermes. Enter the bridge address here, not the model Base URL. The pairing code is not the model API Key.",
  "当前未连接服务器，仅创建演示智能体。": "No server connected. This will create a demo agent only.",
  "继承服务器配置": "Inherit server configuration",
  "创建后可在智能体详情中选择模型。": "Choose a model in the agent details after creation.",
  "返回": "Back",
  "关闭": "Close",
  "取消": "Cancel",
  "设置": "Settings",
  "连接": "Connection",
  "模型": "Models",
  "语音": "Voice",
  "更新": "Updates",
  "外观": "Appearance",
  "初始设置": "Setup",
  "会话": "Conversation",
  "新建智能体": "New agent",
  "智能体": "Agent",
  "群组": "Group",
  "智能体名称": "Agent name",
  "群组名称": "Group name",
  "名称": "Name",
  "成员": "Members",
  "形状": "Shape",
  "颜色": "Colour",
  "已置顶": "Pinned",
  "最近": "Recent",
  "取消置顶": "Unpin",
  "置顶": "Pin",
  "已读": "Read",
  "未读": "Unread",
  "清空": "Clear",
  "退出": "Leave",
  "移除": "Remove",
  "发送": "Send",
  "语音输入": "Dictate",
  "添加附件": "Attach",
  "从相册选择": "Choose from Library",
  "从文件中选择": "Choose from Files",
  "从服务器可用模型中选择": "Choose from available server models",
  "拍摄照片": "Take Photo",
  "正在聆听": "Listening",
  "表情回应": "Tapbacks",
  "通知": "Notifications",
  "声音": "Sounds",
  "应用": "App",
  "触感反馈": "Haptics",
  "关于": "About",
  "版本": "Version",
  "服务器": "Server",
  "深色": "Dark",
  "自动": "Automatic",
  "手动": "Manual",
  "派发模式": "Dispatch mode",
  "自动圆桌": "Auto roundtable",
  "手动 @派发": "Manual @ dispatch",
  "自动圆桌说明": "The first mentioned member responds; others join only when explicitly handed a task. Without a mention, the group takes turns. Up to 20 turns.",
  "手动派发说明": "Only members you @ in your message respond. Agent replies will not automatically trigger handoffs.",
  "保存群组模式": "Save group mode",
  "重新设置": "Run again",
  "主题": "Theme",
  "唯一主题": "Only",
  "开启": "On",
  "桥接服务": "Bridge",
  "已配对设备": "Devices",
  "地址": "Address",
  "状态": "State",
  "主机": "Host",
  "设备": "Device",
  "所在主机": "On the host",
  "本机": "This phone",
  "撤销授权": "Revoke",
  "未连接": "Not connected",
  "正在连接…": "Connecting…",
  "正在读取…": "Reading…",
  "正在配对…": "Pairing…",
  "配对码": "Pairing code",
  "配对本机": "Pair this phone",
  "尚未配对": "not paired",
  "正常响应": "answering",
  "无响应": "not answering",
  "主机默认模型": "the host default",
  "暂无配对设备": "No device paired",
  "刷新": "Refresh",
  "已从 Hermes 刷新数据。": "Read again from Hermes.",
  "断开本机连接": "Disconnect this phone",
  "配对成功，已加载 Hermes 主机上的智能体。": "Paired. The agents below come from Hermes, not from this phone.",
  "未连接 · 桥接服务拒绝连接或未响应": "Not connected · the bridge refused or did not answer",
  "未连接 · 等待配对": "Not connected · nothing answers yet",
  "未连接 · 桥接服务拒绝连接": "Not connected · the bridge refused",
  "未连接 · 当前为演示模式": "Not connected · running the sample",
  "桥接服务无响应": "bridge not answering",
  "演示会话": "sample conversation",
  "无法连接桥接服务，请检查地址、Tailscale 和服务器状态。": "The bridge could not be reached.",
  "桥接服务未响应。": "The bridge did not answer.",
  "无法从桥接服务读取数据。": "The bridge could not be read.",
  "桥接服务未响应，请检查 Tailscale 是否已连接。": "The bridge is not answering. Is Tailscale on?",
  "请先填写桥接服务的 HTTPS 地址。": "Give the bridge an address first.",
  "请填写在服务器上生成的配对码。": "The pairing code is on the host.",
  "桥接服务已运行，但 Hermes 未响应。": "The bridge is up but Hermes is not answering.",
  "连接超时，请检查 Tailscale 和服务器是否正常运行。": "The bridge did not answer in time — is Tailscale on, and the host awake?",
  "该地址无响应，请确认手机与服务器位于同一 Tailscale 网络，且桥接服务已启动。": "Nothing answers at that address. Is the phone on the tailnet, and the bridge running?",
  "配对码被拒绝，请在服务器重新生成配对码。": "That code was refused.",
  "智能体在回复前停止了运行。": "The agent stopped before answering.",
  "与桥接服务的连接已断开。": "The connection to the bridge dropped.",
  "智能体回复超时，已等待超过五分钟。": "The agent took more than five minutes to answer.",
  "回复尚未完成，桥接服务就关闭了连接。": "The bridge closed the stream before the answer ended.",
  "无法连接智能体。": "The agent could not be reached.",
  "无法创建智能体。": "The agent could not be made.",
  "撤销授权后，该设备的令牌将永久失效。Hermes 密钥始终保存在服务器上，由桥接服务读取。": "Revoking a device takes its token away for good. Its Hermes keys were never on it: the bridge reads them here, on the host.",
  "填写服务器通过 Tailscale 提供的 HTTPS 根地址，例如 https://host.tailnet.ts.net。手机与服务器需登录同一 Tailscale 网络。在服务器的 ~/hermes-bridge 目录运行 python3 -m hermes_bridge pair 生成配对码；有效期为 20 分钟，仅能使用一次。": "Enter the server’s Tailscale HTTPS root URL, e.g. https://host.tailnet.ts.net. Connect both devices to the same tailnet. Run python3 -m hermes_bridge pair in ~/hermes-bridge on the server. The code works once and expires in 20 minutes.",
  "会话内容由服务器保存。本机仅保存桥接地址和设备令牌，该令牌只能访问桥接服务。": "Nothing about the conversations is kept here. The token this page earns opens the bridge and nothing else.",
  "暂无智能体": "No agents yet",
  "已连接服务器。创建第一个智能体后，Hermes 会保存它的记忆、外观和会话。": "Your host is connected. Create the first agent and Hermes keeps its memory, its face, and its sessions.",
  "创建智能体": "Create a agent",
  "重新运行初始设置": "Run the setup again",
  "搜索": "Search",
  "搜索智能体": "Search agents",
  "搜索模型": "Search models",
  "没有找到匹配的模型。": "No model by that name.",
  "没有找到匹配的智能体。": "No agent by that name.",
  "暂无会话，点击加号创建第一个会话。": "No conversation yet. The plus makes the first one.",
  "所有会话均已置顶。": "Everything is pinned above.",
  "暂无会话": "No conversation yet",
  "收起操作菜单": "Close the actions",
  "此会话已不存在": "This conversation is gone",
  "此会话已删除，可返回会话列表查看其他会话。": "It was deleted. The chat list has the rest.",
  "长按可添加表情回应、复制或删除": "Long press for tapback, copy or delete",
  "更改表情回应": "Change the tapback",
  "群组详情": "Group details",
  "会话详情": "Conversation details",
  "还没有消息，发送第一条消息开始聊天。智能体的记忆保存在服务器上。": "Nothing said yet. The turn is yours — the agent keeps its memory on the host.",
  "正在思考": "is thinking",
  "语音消息": "Voice note",
  "取消语音输入": "Cancel dictation",
  "发送语音": "Send dictation",
  "给 Hermes 发消息": "Message Hermes",
  "这里展示的是演示文件，不会读取手机上的真实文件。": "Nothing is read from the phone: these are the files of the demo.",
  "将删除该会话，智能体及其记忆仍会保留。": "The conversation goes. The agent stays, with its memory and its session.",
  "将清空当前显示的消息，智能体的记忆和服务器会话仍会保留。": "The bubbles go; the agent stays, with its memory and its session.",
  "该智能体的会话也将移除，其他智能体及其会话不受影响。": "Its conversation goes too. The other agents stay, and every session they hold stays with them.",
  "删除此智能体": "Delete this agent",
  "保存更改": "Save the changes",
  "打开会话": "Open the conversation",
  "记忆保存在服务器上，此处仅修改智能体的名称和外观。": "The memory lives on the host; this sheet only changes the face the app draws.",
  "仅用于当前会话，智能体的记忆保持不变。": "For this conversation only. The agent keeps its memory.",
  "清空此会话？": "Clear this conversation?",
  "删除此会话？": "Delete this conversation?",
  "会话数": "Sessions",
  "1 个会话": "1 session",
  "清空会话": "Clear conversation",
  "删除会话": "Delete conversation",
  "一个智能体，一个会话": "One agent, one session",
  "置顶会话": "Pin to the top",
  "标为已读": "Mark as read",
  "标为未读": "Mark as unread",
  "退出此群组？": "Leave this group?",
  "群组会话将被移除，每个智能体的独立会话仍会保留。": "Its conversation goes; the agents stay, each with its own session.",
  "该智能体将退出群组，其独立会话和记忆仍会保留。": "The agent keeps its own session and memory; only the round loses it.",
  "每个成员独立回复，也可通过 @ 提及其他成员并交接任务。": "Every member answers on its own, and can @ another to hand over the floor.",
  "个独立会话": "separate",
  "退出群组": "Leave group",
  "消息": "Message",
  "你发送的消息": "Yours",
  "智能体的消息": "The agent’s",
  "已复制": "Copied",
  "复制文本": "Copy the text",
  "表情回应和本页删除操作仅在当前应用运行期间有效，不会写入服务器。": "Nothing is stored: a tapback and a delete live until the app closes.",
  "新会话": "New conversations",
  "默认模型": "Default model",
  "所有模型": "All models",
  "当前模型列表为演示内容，选择仅影响应用内显示。实际回复使用服务器当前配置的模型。": "This model list is a demo. Replies use the model currently configured on the server.",
  "创建智能体，或将多个智能体组成群组。": "Create a agent, or bring a few together.",
  "让多个智能体加入同一会话。": "Brings agents together in one conversation.",
  "Anthropic · 默认": "Anthropic · default",
  "每个智能体都有独立的记忆、会话和你选择的外观。": "The agent keeps its own memory, its own session, and the face you picked.",
  "创建群组": "Create group",
  "主机转写": "Host transcription",
  "在本机上": "On this phone",
  "Hermes Bot · 随时连接你的服务器": "Hermes Bot · a window onto your host",
  "初始设置 · 第 1 步，共 3 步": "The setup · 1 of 3",
  "连接你的 Hermes": "Connect your Hermes.",
  "通过服务器上的桥接服务和配对码连接本机。": "The bridge on the host, and a code for this phone.",
  "继续": "Continue",
  "打开连接设置": "Open the connection page",
  "会话内容保存在服务器上。手机仅持有桥接服务的设备令牌，Hermes 密钥始终留在服务器。": "Nothing about the conversation is kept on the phone. The bridge hands out a token; the Hermes keys stay on the host.",
  "第一个智能体 · 第 2 步，共 3 步": "Your first agent · 2 of 3",
  "给它起个名字": "What is it called?",
  "设置你希望使用的智能体名称。": "The name you will call it by.",
  "请先填写名称": "Give it a name",
  "设置完成": "All set.",
  "你的智能体": "Your agent",
  "已创建于": "is on",
  "。Hermes 会保存它的记忆、外观和会话。": ". Hermes keeps its memory, appearance and sessions.",
  "开始使用": "Open the app",
  "Hermes Bot 的桌面端和手机端均采用深色主题，目前尚未提供浅色主题。": "Hermes Bot is dark by construction, in the window and on the phone: the same charcoal, the same paper bubble. No light theme exists to pick.",
  "跟随应用设置": "Follows the App switch",
  "正在检查…": "Looking…",
  "已是最新版本": "Up to date",
  "尚未检查": "Not checked yet",
  "当前应用": "This app",
  "检查更新": "Check for updates",
  "发现更新时": "When there is one",
  "后台下载": "Download in the background",
  "关闭应用后应用更新": "The app takes over when it is closed",
  "自动更新": "Automatic updates",
  "此处为演示功能，不会实际下载或安装更新。手机端请通过巨魔导入新版 IPA 更新。": "This is a demo and does not download or install updates. Import a newer IPA in TrollStore to update the iPhone app.",
  "语音转写": "Transcription",
  "Hermes 主机": "Hermes host",
  "由 Hermes 主机转写 · 当前为演示功能": "Hermes host transcription · demo only",
  "在本机转写 · 当前为演示功能": "On-device transcription · demo only",
  "转写位置说明": "What it means",
  "由运行 Hermes 的服务器处理音频": "The machine running Hermes hears the note",
  "由手机转为文字，不向服务器发送音频": "The phone transcribes it, the host never sees audio",
  "当前语音功能仅演示计时和语音消息，不会开启麦克风或录制音频。": "The dictation of this demo counts the seconds and posts a voice note; no microphone is opened and no audio is requested.",
  "语言": "Language",
  "跟随主机设置": "Follows the host",
  "由主机决定": "Set by the host",
  "总助": "Chief of Staff",
  "默认": "Default",
  "部署": "Deploy",
  "写作": "Writing",
  "定价": "Pricing",
  "研究": "Research",
  "笔记": "Notes",
  "团队": "Crew",
  "已配置": "Configured",
  "收藏": "Favorites",
  "Hermes 默认模型": "Hermes default",
  "圆形": "Circle",
  "鹅卵石": "Pebble",
  "圆角方形": "Squircle",
  "胶囊": "Capsule",
  "三角形": "Triangle",
  "六边形": "Hexagon",
  "云朵": "Cloud",
  "水滴": "Drop",
  "照片": "Photo",
  "文件": "File",
  "相机": "Camera",
  "照片 · 14:06": "Photo · 14:06",
  "2分钟前": "2m",
  "刚刚": "now",
  "周日": "Sun",
  "周一": "Mon",
  "周二": "Tue",
  "周三": "Wed",
  "周四": "Thu",
  "周五": "Fri",
  "周六": "Sat",
  "新建": "New",
  "新智能体": "New agent",
  "当前浏览器": "This browser",
  "正在服务器上创建…": "Starting on the host…",
  "已创建演示智能体。": "Created a demo agent.",
  "群组功能尚未接入 Hermes。": "A group is not wired to Hermes yet.",
  "附件和语音暂不支持发送到桥接服务。": "Files and dictation are not sent to the bridge yet.",
  "Atlas · 第 412 次部署已成功。": "Atlas · Deploy 412 is green.",
  "3 个智能体 · 各自独立会话": "3 agents · one session each",
  "本周摘要：三件重要的事。": "Your week, condensed — three things.",
  "回滚流程已测试，正在创建 #218。": "Rollback path is tested. Opening #218.",
  "发布说明已起草，共 240 字。": "Launch note drafted. 240 words.",
  "定价页面有两种方案。": "Two options for the pricing page.",
  "已保留三个备选方案，检查均已通过。": "I kept the three alt routes, all green.",
  "访谈笔记已保存到资料库。": "The interview notes are in the vault.",
  "早上好。我已检查三次发布，一切正常。有两件事需要你关注。": "Morning. I read the three releases before you woke up. Nothing broke; two things are worth your attention.",
  "简短一点，每项修复用一句话说明。": "Keep it short. One line per fix.",
  "好的。\n\n• 第 412 次部署成功，已测试回滚。\n• 账单回调重试两次后投递成功。\n• 搜索索引已在夜间重建。": "Done.\n\n• Deploy 412 — green, rollback tested.\n• Billing webhook — retried twice, then delivered.\n• Search index — rebuilt overnight.",
  "再为手机端界面创建一个 PR。": "And open a PR for the mobile shell.",
  "已创建 #218，仅修改消息输入框，可以先行发布。": "Opened #218. It only touches the composer, so it can ship before the rest.",
  "第 412 次部署成功，回滚流程已测试两次。": "Deploy 412 is green. Rollback path tested twice.",
  "发布说明已起草，共 240 字，没有使用感叹号。": "Launch note is drafted. 240 words, no exclamation marks.",
  "部署后发布说明。@Atlas 请留意错误。": "Ship the note after the deploy. @Atlas keep an eye on errors.",
  "收到。如无变化，我会在 18:00 汇报。": "Noted. I’ll report at 18:00 unless something moves.",
  "回滚流程已测试。正在创建 #218，包含回滚脚本和两个失败用例。": "Rollback path is tested. Opening #218 with the revert script and the two failing cases.",
  "好的，这个 PR 就包含这些内容。": "Good. Nothing else in that PR.",
  "发布说明已起草，共 240 字，包含一条测试版反馈，没有感叹号。": "Launch note drafted. 240 words, one quote from the beta, no exclamation marks.",
  "定价页有两种方案：每个档位单独一页，或在同一页切换。切换更直接，独立页面更清晰。": "Two options for the pricing page: one page per tier, or one page and a switch. The switch is honest, the pages are clearer.",
  "已保留三个备选方案，检查均通过，中间的方案少 40 行代码。": "I kept the three alt routes, all green. The middle one is 40 lines shorter.",
  "访谈笔记已保存到资料库：六场访谈，三个主题。": "The interview notes are in the vault. Six sessions, three themes.",
  "3 个智能体已加入 · 会话相互独立": "3 agents joined · sessions kept separate",
  "今天 · 14:04": "Today · 14:04",
  "会话开始于昨天 09:12": "Session started yesterday, 09:12",
  "今天 · 14:02": "Today · 14:02",
  "打开": "Open",
  "正在连接": "Connecting",
  "当前": "Current",
  "桥接服务返回 HTTP {0}": "The bridge returned HTTP {0}",
  "语音消息 · {0}": "Voice note · {0}",
  "{0} · 会话 {1}": "{0} · session {1}",
  "删除 {0}？": "Delete {0}?",
  "移除 {0}？": "Remove {0}?",
  "颜色 {0}": "Colour {0}",
  "打开 {0}": "Open {0}",
  "Hermes 主机 · {0}": "Hermes host · {0}",
  "已连接 · {0}{1}": "Connected · {0}{1}",
  " · 桥接服务 {0}": " · bridge {0}",
  "撤销 {0} 的授权": "Revoke {0}",
  "回应 {0}": "React {0}",
  "已连接 · {0}": "Connected · {0}",
  "将在 {0} 上创建“{1}”的 Hermes 配置。": "Create the Hermes profile “{1}” on {0}.",
  "{0}分钟前": "{0}m ago",
  "{0}小时前": "{0}h ago",
  "{0} 条消息": "{0} messages",
  "{0} · 已创建演示群组。": "{0} · Demo group created.",
  "{0} 个智能体 · 各自独立会话": "{0} agents · one session each",
  "Hermes 执行失败：{0}": "Hermes failed: {0}",
  "· 会话": "· session",
  "配对码错误或已过期，请在服务器上重新生成。": "The pairing code is wrong or has expired. Generate a new one on the server.",
  "尝试次数过多，请等待几分钟后重试。": "Too many attempts. Wait a few minutes and try again.",
  "本机尚未授权或授权已撤销，请重新配对。": "This device is not authorized or its access was revoked. Pair it again.",
  "服务器尚未配置此智能体的 API_SERVER_KEY，请在服务器上配置并重启 Hermes。": "This agent has no API_SERVER_KEY. Configure it on the server and restart Hermes.",
  "服务器的 API_SERVER_KEY 与 Hermes 网关不匹配，请检查服务器配置。": "API_SERVER_KEY does not match the Hermes gateway. Check the server configuration.",
  "桥接服务无法连接 Hermes，请检查服务器上的 Hermes 网关和 API 服务。": "The bridge cannot reach Hermes. Check the gateway and API service on the server.",
  "找不到该智能体，请刷新服务器数据。": "Agent not found. Refresh the server data.",
  "Hermes 未返回会话编号，请检查服务器日志。": "Hermes returned no session ID. Check the server logs.",
  "找不到该配对设备，请刷新设备列表。": "Device not found. Refresh the device list.",
  "请输入会话名称。": "Enter a conversation name.",
  "请先输入消息内容。": "Enter a message first.",
  "发送内容为空。": "Nothing was sent.",
  "发送内容过大，请缩小后重试。": "The content is too large. Reduce its size and try again.",
  "请求格式错误，请检查应用与桥接服务的版本。": "Invalid request format. Check the app and bridge versions.",
  "请求长度无效，请重试。": "Invalid request length. Try again.",
  "设置格式无效，请重试。": "Invalid preferences format. Try again.",
  "桥接服务不支持此接口，请检查地址和服务版本。": "The bridge does not support this endpoint. Check its address and version.",
  "桥接服务发生内部错误，请查看服务器日志。": "An internal bridge error occurred. Check the server logs.",
  "配置名称格式无效，请使用小写英文字母、数字或连字符。": "Use lowercase English letters, numbers or hyphens for the profile name.",
  "该名称由 Hermes 保留，请换一个名称。": "This name is reserved by Hermes. Choose another name.",
  "该智能体已存在，请换一个名称。": "This agent already exists. Choose another name.",
  "不支持此颜色，请重新选择。": "Unsupported colour. Choose another one.",
  "不支持此外观形状，请重新选择。": "Unsupported shape. Choose another one.",
  "主智能体是 Hermes 本身，无法删除。": "The primary agent is Hermes itself and cannot be deleted.",
  "Hermes 回复超时，请稍后重试。": "Hermes timed out. Try again later.",
  "Hermes 长时间没有返回数据，请检查服务器状态。": "Hermes has not returned data for a while. Check the server.",
  "跟随系统": "System",
  "界面语言": "Interface language",
  "切换界面语言不会翻译服务器返回的聊天内容。": "Changing the interface language does not translate conversations from the server.",
  "无法保存语言设置，重启后可能恢复默认语言。": "The language setting could not be saved and may reset after restarting.",
  "切换": "Switch",
  "当前模型": "Current model",
  "手动选择": "Custom selection",
  "没有匹配的模型": "No matching models",
  "未发现模型？可在下方输入模型 ID。": "No models found? Enter a model ID below.",
  "通过模型 ID 添加": "Add by model ID",
  "请填写此提供商支持的模型 ID。": "Enter a model ID supported by this provider.",
  "下一条消息生效 · 密钥由服务器管理": "Applies to your next message · Keys stay on the server",
  "为每个智能体选择合适的模型": "Choose the right model for each agent",
  "将清空本机显示的消息，下一条消息会开启新的服务器会话；智能体的记忆仍保留在服务器上。": "Clears the messages on this phone. Your next message starts a new server session; the agent's memory stays on the server.",
  "将清空当前显示的消息。": "Clears the messages shown here.",
  "将删除服务器上的这个会话，智能体及其记忆仍会保留。": "Deletes this conversation on the server. The agent and its memory remain.",
  "无法创建智能体：{0}": "Could not create the agent: {0}",
  "无法保存智能体。": "Could not save the agent.",
  "无法删除智能体。": "Could not delete the agent.",
  "服务器未删除智能体：{0}": "The server did not delete the agent: {0}",
  "无法删除服务器会话。": "Could not delete the server session.",
  "已停止": "Stopped",
  "连接已改变，请重新发送。": "The connection changed. Please send again.",
  "正在使用工具：{0}": "Using tool: {0}",
  "停止": "Stop",
  "附件和语音尚未接入 Hermes": "Attachments and voice are not connected to Hermes yet",
  "重试连接": "Retry connection",
  "巨魔覆盖安装": "Install over in TrollStore",
  "演示": "Demo",
  "连接 Hermes": "Connect Hermes",
  "服务器 Hermes 未启用定时任务，请更新 Hermes 并保持网关与 cron 运行。": "Scheduled tasks are not enabled in the server's Hermes. Update Hermes and keep the gateway and cron running.",
  "该定时任务已不存在，请刷新。": "This scheduled task no longer exists. Refresh.",
  "定时任务无效：{0}": "Invalid schedule: {0}",
  "每{0}天": "every {0}d",
  "每{0}小时": "every {0}h",
  "每{0}分钟": "every {0}m",
  "未命名任务": "Untitled task",
  "{0} 分钟": "{0} min",
  "{0} 天": "{0} d",
  "{0} 小时": "{0} h",
  "{0}后": "in {0}",
  "{0}前": "{0} ago",
  "已暂停": "Paused",
  "尚未运行": "Never run",
  "{0}失败：{1}": "Failed {0}: {1}",
  "{0}失败": "Failed {0}",
  "{0}已运行，但投递失败：{1}": "Ran {0}, but delivery failed: {1}",
  "{0}已运行": "Ran {0}",
  "请填写任务名称。": "Name the task.",
  "任务名称不能超过 200 个字符。": "The name can be at most 200 characters.",
  "请填写运行时间：cron 表达式、间隔或日期。": "Enter when it runs: a cron expression, an interval or a date.",
  "请填写要智能体做什么。": "Say what the agent should do.",
  "任务内容不能超过 5000 个字符。": "The task can be at most 5000 characters.",
  "重复次数必须是 1 到 10000 的整数。": "Repeat must be a whole number from 1 to 10000.",
  "一次运行": "A run",
  "保留在服务器": "Kept on the server",
  "交给 {0} 的聊天": "Handed to {0}'s chat",
  "投递到 {0}": "Delivered to {0}",
  "服务器上还没有定时任务": "No scheduled tasks on the server yet",
  "有 1 个任务的下次运行时间已过，请刷新或检查服务器调度器。": "The next run time for 1 task has passed. Refresh or check the server scheduler.",
  "有 {0} 个任务的下次运行时间已过，请刷新或检查服务器调度器。": "The next run time for {0} tasks has passed. Refresh or check the server scheduler.",
  "描述": "Description",
  "定时任务": "Scheduled tasks",
  "未设置": "Not set",
  "查看": "View",
  "保存": "Save",
  "最近运行": "Recent runs",
  "立即运行": "Run now",
  "暂停": "Pause",
  "恢复": "Resume",
  "自定义": "Custom",
  "新建定时任务": "New scheduled task",
  "创建": "Create",
  "任务名称": "Task name",
  "运行时间": "When it runs",
  "要做什么": "What to do",
  "加载中…": "Loading…",
  "重试": "Retry",
  "下次运行": "Next run",
  "上次运行": "Last run",
  "按服务器时区": "In the server's time zone",
  "每天 9:00": "Daily 9:00",
  "每 2 小时": "Every 2 hours",
  "{0} 个任务": "{0} tasks",
  "已计划": "Scheduled",
  "已完成": "Done",
  "失败": "Failed",
  "未知": "Unknown",
  "无法读取定时任务。": "Could not read scheduled tasks.",
  "无法读取运行记录，请刷新重试。": "Could not load run history. Refresh to retry.",
  "无法读取这次运行。": "Could not read this run.",
  "操作失败，请重试。": "That did not work. Try again.",
  "描述未保存，请重试。": "The description was not saved. Try again.",
  "角色标签": "Role tag",
  "例如：研究助理": "e.g. Research assistant",
  "已创建。": "Created.",
  "正在运行…": "Running…",
  "这次运行没有可显示的消息": "This run has no messages to show",
  "已开始运行，结果稍后出现在最近运行里。": "Started. The result appears under Recent runs shortly.",
  "说明这个智能体负责什么。从下一次新会话生效，保存在服务器 SOUL.md 中由本应用管理的段落。": "Say what this agent is for. It applies from the next new session and is saved in the app-managed part of SOUL.md on the server.",
  "服务器启用 cron 后，也可以直接在聊天里说“每天 9 点……”，智能体会自己创建任务。": "Once cron is enabled on the server, you can also tell the agent in chat \"every day at 9…\" and it creates the task itself.",
  "例如：每天整理科技新闻，用中文写成 5 条要点。": "For example: every day, sum up tech news in 5 bullet points.",
  "例如：负责每天的科技新闻简报": "For example: writes the daily tech news brief",
  "例如：早间新闻": "For example: Morning news",
  "投递": "Delivery",
  "智能体的描述与定时任务": "Agent description and scheduled tasks",
  "运行记录": "Run log",
  "任务": "Task",
  "回复失败": "Reply failed",
  "连接已改变，请重试。": "The connection changed. Try again.",
  "会话记录": "Session history",
  "应用会话": "App conversations",
  "查看会话：{0}": "View session: {0}",
  "已归档": "Archived",
  "暂无会话记录": "No sessions yet",
  "无法读取会话记录。": "Could not load session history.",
  "无法读取会话内容。": "Could not read this conversation.",
  "此会话暂无消息": "This conversation has no messages",
  "最多显示前 200 条消息": "Showing up to the first 200 messages",
  "设置未保存，请重试。": "Settings were not saved. Try again.",
  "未接入系统推送": "Push notifications not connected",
  "长按可复制或删除": "Long press to copy or delete",
  "无法读取这一页，请刷新重试。": "Could not load this page. Refresh to retry.",
  "请更新服务器桥接服务以查看全部来源的会话。": "Update the server bridge to browse sessions from all sources.",
  "来源未知": "Unknown source",
  "服务器会话": "Server sessions",
  "刷新会话": "Refresh sessions",
  "查看智能体：{0}": "View agent: {0}",
  "搜索已加载会话": "Search loaded sessions",
  "全部": "All",
  "其他来源": "Other sources",
  "已加载 {0} 个会话": "{0} sessions loaded",
  "已加载会话中没有匹配项": "No matches in loaded sessions",
  "加载更多会话": "Load more sessions",
  "只读记录": "Read-only history",
  "工具": "Tool",
  "系统": "System",
  "非文本消息": "Non-text message",
  "加载后续消息": "Load next messages",
  "更新方式": "Update method",
  "通过巨魔导入新版 IPA，覆盖安装即可更新。": "Import the new IPA into TrollStore and replace the installed app to update.",
  "任务 {0}/{1}": "Tasks {0}/{1}",
  "展开任务列表": "Show task list",
  "收起任务列表": "Hide task list",
  "待处理": "Pending",
  "进行中": "In progress",
  "已取消": "Cancelled",
  "请选择不超过 25 MB 的非空文件。": "Choose a non-empty file up to 25 MB.",
  "附件上传失败，请重试。": "Attachment upload failed. Please retry.",
  "服务器未返回有效的附件路径。": "The server did not return a valid attachment path.",
  "已取消上传。": "Upload cancelled.",
  "附件上传超时，请重试。": "Attachment upload timed out. Please retry.",
  "附件上传失败，请检查网络后重试。": "Attachment upload failed. Check your connection and retry.",
  "语音暂不支持发送到桥接服务。": "Voice messages are not yet supported by the bridge.",
  "请选择要发送的附件。": "Choose an attachment to send.",
  "无法使用相机": "Camera unavailable",
  "请在系统设置中允许访问相机。": "Allow camera access in system settings.",
  "无法添加附件": "Could not add attachment",
  "请选择其他文件或重试。": "Choose another file or try again.",
  "部分 Codex 历史会话暂不可用。": "Some historical Codex chats are currently unavailable.",
  "无法读取 Codex 项目和会话。": "Could not load Codex projects and chats.",
  "账号与智能体": "Accounts and agents",
  "统一管理外部智能体账号和 Codex 工作区；每个 Cue / Muse 账号对应一个 Bot，可加入普通群组协作。": "Manage external agent accounts and the Codex workspace together; each Cue / Muse account maps to one Bot that can join regular groups.",
  "Codex 工作区 · Magpie": "Codex workspace · Magpie",
  "连接 Hermes 后可读取 Codex 项目和会话。": "Connect to Hermes to load Codex projects and chats.",
  "通过你电脑上已登录的 Codex / Magpie 会话读取项目、查看对话并发送消息；不会另开 Codex 进程或替换 Magpie 的模型与登录。": "Use your signed-in Codex / Magpie session on the computer to browse projects, view chats and send messages; no separate Codex process or replacement login/model is used.",
  "Codex 监督员": "Codex supervisor",
  "未连接 Hermes": "Hermes is not connected",
  "{0} 个项目组": "{0} project groups",
  "打开 Codex Bot": "Open Codex Bot",
  "打开 Codex 会话：{0}": "Open Codex chat: {0}",
  "正在读取 Codex 项目和会话…": "Loading Codex projects and chats…",
  "加载更多 Codex 会话": "Load more Codex chats",
  "刷新 Codex 项目与会话": "Refresh Codex projects and chats",
  "打开 Codex 工作区": "Open Codex workspace",
  "无法读取 Codex 会话。": "Could not load Codex chats.",
  "电脑上暂无可用的 Codex 会话。": "No Codex chats are available on this computer.",
  "由 Codex 监督员分析证据并提出纠偏建议。": "The Codex supervisor analyzes evidence and suggests corrections.",
  "未找到 Codex 监督员，请刷新智能体列表。": "Codex supervisor was not found. Refresh the agent list.",
  "需要 Codex companion": "Codex companion required",
  "在运行 Codex 的 Windows 电脑上启动 companion，并保持 SSH 反向隧道连接到服务器。": "Start the companion on the Windows computer running Codex and keep the SSH reverse tunnel to the server open.",
  "展开全部输出（{0}）": "Show all output ({0})",
  "展开全文": "Show full text",
  "未归类项目": "Other",
  "智能体回复": "Agent replies",
  "回复已完成": "Reply ready",
  "系统通知已关闭": "System notifications are off",
  "请在手机上授权通知": "Allow notifications on your phone",
  "无法读取通知权限": "Could not read notification permission",
  "尚未授权系统通知": "System notifications need permission",
  "打开系统设置": "Open system settings",
  "允许通知": "Allow notifications",
  "朗读回复": "Read replies aloud",
  "完成语音输入": "Finish dictation",
  "去设置": "Open Settings",
  "无法使用语音输入": "Can't use dictation",
  "手机识别": "On iPhone",
  "iPhone 语音识别": "iPhone speech recognition",
  "识别结果会填入输入框，确认后再发送": "Recognized text goes into the message box. Review it before sending.",
  "请在系统设置中允许 Hermes Bot 使用麦克风和语音识别。": "Allow Hermes Bot to use the microphone and speech recognition in Settings.",
  "请在 iPhone 设置中开启 Siri 与听写后重试。": "Turn on Siri & Dictation in iPhone Settings, then try again.",
  "语音识别需要网络，请稍后重试。": "Speech recognition needs a network connection. Try again later.",
  "没有听到声音，请再试一次。": "No speech was heard. Try again.",
  "当前语言不支持语音识别。": "Speech recognition doesn't support the current language.",
  "语音输入被中断，请重试。": "Dictation was interrupted. Try again.",
  "语音识别正忙，请稍后重试。": "Speech recognition is busy. Try again later.",
  "语音输入失败，请重试。": "Dictation failed. Try again.",
  "识别方式": "Method",
  "麦克风与语音识别": "Microphone and speech recognition",
  "没有成员回复。": "No member replies were received.",
  "请填写 Manus API Key。": "Enter a Manus API key.",
  "无法连接 Manus API，请检查网络。": "Could not connect to the Manus API. Check your network.",
  "Manus API 未返回可用积分。": "The Manus API did not return available credits.",
  "Manus API 未返回 Agent 列表。": "The Manus API did not return an agent list.",
  "Manus API 未返回会话消息。": "The Manus API did not return conversation messages.",
  "Muse 未确认本次消息发送。": "Muse did not confirm this message.",
  "Muse 拒绝了本次消息。": "Muse rejected this message.",
  "Muse 返回的发送确认缺少会话或消息 ID。": "Muse's send acknowledgement is missing a session or message ID.",
  "Muse 会话": "Muse session",
  "额度暂未同步": "Quota has not synced yet",
  "已保存的 Cue 账号": "Saved Cue accounts",
  "至少选择两个有原生会话的 Cue Agent。": "Select at least two Cue agents with native conversations.",
  "Cue 原生协作群": "Cue native collaboration group",
  "这些群组保存在本机，并直接向成员的 Cue 原生会话发送消息，不经过桥接邮箱或桌面端。": "These groups are stored on this device and send messages directly to members' native Cue conversations, without a bridge mailbox or desktop app.",
  "新建 Cue 协作群": "New Cue collaboration group",
  "先在 Cue 手机账号页登录并同步真实账号 Agent。": "First sign in and sync agents from the Cue account page.",
  "缺少原生会话": "Native conversation missing",
  "创建 Cue 协作群": "Create Cue collaboration group",
  "每条群消息会同时发送给所有成员；成员回答通过各自 Cue 原生实时流返回。当前群组仅支持 Cue 原生 Agent。": "Each group message is sent to all members. Replies arrive through each member's native Cue live stream. This group currently supports only native Cue agents.",
  "正在发送…": "Sending…",
  "发送给全部成员": "Send to all members",
  "Muse 尚未确认登录或未返回账号 ID。请先完成登录后重试。": "Muse has not confirmed sign-in or returned an account ID. Finish signing in and try again.",
  "额度暂时无法刷新，显示上次读取结果。": "Quota could not be refreshed. Showing the last retrieved values.",
  "Muse 手机账号": "Muse account on iPhone",
  "在此 iPhone 内直接登录 Muse。Cookie 保存在 iOS Keychain，不经过 Hermes 或桌面端。": "Sign in to Muse directly on this iPhone. Cookies are stored in iOS Keychain and do not pass through Hermes or a desktop app.",
  "已保存的 Muse 账号": "Saved Muse accounts",
  "个原生会话": " native conversations",
  "退出 Muse 账号": "Sign out of Muse",
  "正在同步 Muse…": "Syncing Muse…",
  "正在打开 Muse 官方登录页…": "Opening Muse's official sign-in page…",
  "真实 Muse 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。": "Muse sign-in requires the native iOS WebView. Continue in the iPhone app.",
  "Muse 登录页加载失败，请检查网络。": "Could not load Muse sign-in. Check your network.",
  "Muse 原生会话": "Muse native conversations",
  "Muse 额度": "Muse quota",
  "主额度": "Main quota",
  "额外额度": "Additional quota",
  "把真实 Cue / Muse 账号绑定为一个 Bot。": "Link a real Cue or Muse account as a bot.",
  "原生账号": "Native account",
  "选择已登录的真实账号": "Choose a signed-in account",
  "登录 Cue 账号": "Sign in to Cue",
  "在手机内授权，回来后选择账号": "Authorize on your phone, then return to choose an account",
  "登录 Muse 账号": "Sign in to Muse",
  "在手机内授权，回来后选择会话": "Authorize on your phone, then return to choose a conversation",
  "登录并同步账号后，可在此选择账号和会话。": "After signing in and syncing, choose an account and conversation here.",
  "请先在设置中登录 Cue 或 Muse 账号。": "First sign in to Cue or Muse in Settings.",
  "直接使用已登录的真实 Cue / Muse 账号，不经过 Hermes。": "Use the signed-in Cue or Muse account directly, without routing through Hermes.",
  "直接登录": "Sign in directly",
  "Cue / Muse 账号管理": "Cue / Muse account manager",
  "管理账号": "Manage accounts",
  "所有手机端 Cue / Muse 账号都在这里管理。登录后可将一个账号会话绑定为一个 Bot，再加入普通群组与其他智能体协作。": "Manage all Cue / Muse accounts on this phone here. After signing in, link an account conversation as a bot and add it to regular groups with other agents.",
  "尚未绑定账号": "No account linked yet",
  "正在读取已绑定账号…": "Loading linked accounts…",
  "刷新账号列表": "Refresh account list",
  "账号登录状态由手机本机保存；账号不可用时可进入对应平台重新授权。": "Account sign-in is stored on this phone. If an account stops working, reopen its platform and authorize again.",
  "{0} 个 Bot": "{0} bots",
  "管理 {0} 账号": "Manage {0} accounts",
  "登录 {0} 账号": "Sign in to {0}",
  "完成授权后，点“检查账号并同步”保存账号，再到创建 Bot 中绑定。登录 Cookie 保存在本机 iOS Keychain，仅供本机直连 Cue 使用。": "After authorization, tap Check account and sync to save it, then link it when creating a bot. Sign-in cookies stay in this iPhone's iOS Keychain for direct Cue access.",
  "完成授权后，点“检查账号并同步”保存账号，再到创建 Bot 中绑定。登录 Cookie 保存在本机 iOS Keychain。": "After authorization, tap Check account and sync to save it, then link it when creating a bot. Sign-in cookies stay in this iPhone's iOS Keychain.",
  "在账号中心登录，再回来绑定为 Bot": "Sign in from Account Manager, then return to link it as a bot",
  "管理 Cue / Muse 账号": "Manage Cue / Muse accounts",
  "已绑定 {0} 原生账号": "Linked {0} native account",
  "无": "None",
  "Muse 未返回有效的会话列表，未创建新会话。": "Muse did not return a valid conversation list. No conversation was created.",
  "Muse 创建会话没有返回有效会话 ID。": "Muse did not return a valid conversation ID when creating the conversation.",
  "该账号尚无可用的原生会话。": "This account has no available native conversation.",
  "Cue 账号尚无可用 Agent 会话，请先在账号管理中同步并确认 Agent。": "This Cue account has no available Agent conversation. Sync and confirm an Agent in account management first.",
  "该账号尚无可用的原生会话。请先刷新账号会话后再创建 Bot。": "This account has no available native conversation. Refresh its conversations before creating a bot.",
  "无法刷新账号会话。": "Could not refresh account conversations.",
  "无法切换账号会话。": "Could not switch account conversations.",
  "账号会话": "Account conversations",
  "新建 Muse 会话": "New Muse conversation",
  "无法创建 Muse 会话。": "Could not create a Muse conversation.",
  "正在同步…": "Syncing…",
  "刷新会话列表": "Refresh conversation list",
  "暂时无法验证账号登录状态，已保留现有登录会话。请检查网络后重试。": "Could not verify the account sign-in right now. The existing session is preserved. Check your network and try again.",
  "在此 iPhone 内通过 Cue 官方登录页授权。完成授权后，点“检查账号并同步”保存账号，再到创建 Bot 中绑定。登录 Cookie 保存在本机 iOS Keychain，仅供本机直连 Cue 使用。": "Authorize through Cue's official sign-in page on this iPhone. After authorization, tap Check account and sync to save the account, then link it when creating a bot. Sign-in cookies stay in this iPhone's iOS Keychain for direct Cue access only.",
  "在此 iPhone 内通过 Muse 官方登录页授权。完成授权后，点“检查账号并同步”保存账号，再到创建 Bot 中绑定。登录 Cookie 保存在本机 iOS Keychain。": "Authorize through Muse's official sign-in page on this iPhone. After authorization, tap Check account and sync to save the account, then link it when creating a bot. Sign-in cookies stay in this iPhone's iOS Keychain.",
  "创建 / 打开这个账号的 Bot": "Create / open this account's bot",
  "重新绑定会话": "Reconnect account session",
  "授权待确认": "Authorization not yet verified",
  "登录的是另一个账号。请登录原账号，或选择添加新账号。": "A different account is signed in. Sign in to the original account or choose to add another.",
  "暂未能确认账号身份，未替换已保存的授权。请重试。": "The account could not be verified, so the saved authorization was preserved. Please retry.",
  "请在账号中心登录账号并创建 Bot。已创建且有真实会话的账号 Bot 可在群组成员中选择。": "Sign in and create a bot in Account Center first. Account bots with real sessions can be selected as group members.",
  "一个账号对应一个 Bot；账号中心负责授权和 Bot 外观，群组负责跨平台任务交接。": "Each account has one bot. Manage authorization and bot appearance in Account Center; assign cross-platform work in groups.",
  "一个账号只对应一个 Bot；名称、头像和会话在账号中心管理": "One bot per account; manage its name, avatar and session in Account Center.",
  "选择已登录的账号 Bot": "Choose a signed-in account bot",
  "打开 Cue / Muse 账号中心": "Open Cue / Muse Account Center",
  "账号 Bot 使用该账号自己的会话；不调用平台模型 API，可在普通群组中与其他成员协作。": "Account bots use their account's own sessions, not platform model APIs, and can collaborate with other members in regular groups.",
  "Muse 账号尚无已验证的原生会话，请先在账号管理中同步会话。": "This Muse account has no verified native session. Sync its sessions in Account Center first.",
  "为 {0} 创建 Bot": "Create a bot for {0}",
  "个 Cue Agent": " Cue agents",
  "添加 {0} 账号": "Add {0} account",
  "无法绑定 Cue Bot。": "Could not link the Cue bot.",
  "无法绑定 Muse Bot。": "Could not link the Muse bot.",
  "授权另一个 Cue 账号": "Authorize another Cue account",
  "授权另一个 Muse 账号": "Authorize another Muse account",
  "退出 Cue 授权": "Sign out of Cue",
  "退出 Muse 授权": "Sign out of Muse",
  "Muse 登录已过期，请重新登录并检查账号。": "The Muse session has expired. Sign in again and verify the account.",
  "Muse 账号恢复失败，请重新打开账号后重试。": "Could not restore the Muse account. Reopen it and try again.",
  "打开 Bot": "Open bot",
  "创建 Bot": "Create bot",
  "授权 / 管理账号": "Authorize / manage account",
  "将自动创建首个会话": "The first conversation will be created automatically",
  "尚无可用 Agent 会话": "No available Agent conversation",
  "找不到已绑定的账号。": "The linked account could not be found.",
  "所选会话已不存在，请刷新账号后重试。": "The selected conversation no longer exists. Refresh the account and try again.",
  "会话已切换，正在同步历史。": "Conversation switched. Syncing history.",
  "只有 Muse 支持在此创建新会话。": "Only Muse supports creating a new conversation here.",
  "Muse 未返回有效会话 ID，未切换当前 Bot。": "Muse did not return a valid conversation ID. The bot was not switched.",
  "已创建 Muse 会话，正在同步。": "Muse conversation created. Syncing.",
  "Cue Agent 列表刷新失败。": "Could not refresh the Cue Agent list.",
  "Muse 没有返回有效会话 ID。": "Muse did not return a valid conversation ID.",
  "该账号尚未创建 Bot。": "This account does not have a bot yet.",
  "Cue 账号尚无可用的原生 Agent 会话。": "This Cue account has no native agent conversation available.",
  "智能体未返回可用于协作的文本。": "The agent returned no text that can be shared with the group.",
  "交接目标不在当前群组内，已忽略。": "The handoff target is not in this group and was ignored.",
  "Muse 账号尚无已验证的登录会话，请先重新授权。": "This Muse account has no verified signed-in session. Authorize it again.",
  "Muse 会话列表读取失败（HTTP {0}）。": "Could not load Muse conversations (HTTP {0}).",
  "无法绑定 Bot。": "Could not link the bot.",
  "Bot 创建未完成，请重试。": "Bot creation did not complete. Try again.",
  "编辑 Bot 名称与头像": "Edit bot name and avatar",
  "重新绑定 Bot 会话": "Relink bot conversation",
  "编辑 Bot": "Edit bot",
  "Bot 名称": "Bot name",
  "Cue / Muse 账号 Bot": "Cue / Muse account bots",
  "已绑定": "Linked",
  "已登录，可创建 Bot": "Signed in; ready to create a bot",
  "暂无可用会话": "No conversations available",
  "无法为这个群组成员创建独立会话。": "Could not create a dedicated conversation for this group member.",
  "Muse 没有返回有效的群组会话 ID。": "Muse returned no valid group conversation ID.",
  "无法确认 Muse 群组会话，已停止派发以避免写入私聊。": "Could not verify the Muse group conversation. Dispatch stopped to avoid sending to a private chat.",
  "已完成协作并形成最终答复。": "Collaboration is complete and has a final answer.",
  "已将任务从「{0}」交接给「{1}」。": "Task handed off from '{0}' to '{1}'.",
  "手动派发模式下请先 @ 一位群成员。": "In manual dispatch mode, @ a group member first.",
  "本轮已达到最大交接次数 {0}，可继续发送消息开始新一轮。": "This round reached its handoff limit of {0}. Send another message to start a new round.",
  "等待你 @ 指定下一位群成员。": "Waiting for you to @ the next group member.",
  "Cue 实时连接已关闭，请重试。": "Cue's live connection closed. Try again.",
  "Cue Agent 执行失败。": "Cue agent failed to run.",
  "Cue 已结束本轮，但没有返回回复文本。": "Cue ended this turn without returning reply text.",
  "Muse 执行失败。": "Muse failed to run.",
  "{0} 个智能体 · 原生账号群组": "{0} agents · Native account group",
  "混合群还包含 Hermes 智能体，请先连接 Hermes 服务。": "This mixed group also contains Hermes agents. Connect to the Hermes server first.",
  "已创建原生账号群组。": "Native account group created.",
  "群组至少需要两个智能体。": "A group needs at least two agents.",
  "Muse 已接受消息。": "Muse accepted the message.",
  "需要连接 Hermes 服务才能向该成员发送消息。": "Connect to the Hermes server to message this member.",
  "Hermes 连接已改变，请重试。": "The Hermes connection changed. Try again."
};