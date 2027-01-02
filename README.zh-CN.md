# RevCut

**多语视频改版的三方合并工具。** 对照旧母片、新剪辑和已经审过的译文与配音，逐句判断哪些能跟着镜头移动，哪些需要重录，哪些必须由人裁决。

**[零安装体验多语配音审听与 Isochronous Dub Fit 槽位拟合](https://xixihhhh.github.io/revcut/dub-review-demo.html?lang=zh)** · 试听英、日、中三语 M&E 闪避，并切换中→英/日/西语超长台词体验无变调 `atempo` 拟合与撞轨归零。

[在线试听与离线审阅](https://xixihhhh.github.io/revcut/?lang=zh) · [下载完整课程](https://xixihhhh.github.io/revcut/course.zip) · [English](README.md) · [v0.5.0](https://github.com/xixihhhh/revcut/releases/tag/v0.5.0) · [协议](src/spec/README.md)

[![RevCut 实际录屏，试听、复核并导出改版计划](docs/assets/demo.gif)](https://xixihhhh.github.io/revcut/?lang=zh)

演示把课程合成语音原速排进 10 个镜头，按时间和语种排列 27 条记录。第 4 条是第二句英文，撤审后剩 14 条可用、13 条待审。播放器使用独立签回的参考混音，试听不会批准任何试改。页面复用 RevCut 合并和确认逻辑，按键声换为雨声后额外要求重听全部 27 条混音。命令行校验会检查底轨是否符合交付记录和可选原件，原配音审批仍然保留。

要重制试听音频，请先安装支持 libopus 的 FFmpeg 和 ffprobe，再依次运行 `npm ci`、`npm run demo:audio`、`npm run build:web`。[制作脚本](scripts/dub-review-audio.mjs)从零合成音效，渲染和校验两套混音，从 48 kHz PCM 每 20 毫秒提取波峰。网页播放压缩后的 Ogg Opus 文件，常规构建直接使用仓库里的样例。

## v0.5 多语配音时长自适应拟合、标准 Timeline Patch v1 导出与混音交付

```sh
revcut fit --project project.json --report fit-plan.json
revcut fit --project project.json --apply --out fitted --me-track me.wav
revcut patch --fit-report fitted/fit-report.json --fps 24 --out dub.timeline-patch.v1.json
revcut apply --plan confirmed.json --me-track me.wav --out delivery
revcut verify --plan confirmed.json --out delivery --me-track me.wav
revcut export-nle --plan confirmed.json --delivery delivery --to fcpxml --out Edit.fcpxmld --lang zh
revcut export-nle --plan confirmed.json --delivery delivery --to otio --out Edit.otio
revcut export-nle --plan confirmed.json --delivery delivery --to manifest --out handoff
```

- **一键导出标准 `CutBridge Timeline Patch v1`（`revcut patch`）**　将 RevCut 完成的 Isochronous Dub Fit（绿/黄拟合音轨、精确槽位时间码与帧区间、48 kHz 声道元数据及红牌 `needs_script_trim` 待修标记）确定性编译为标准 `cutbridge.timeline-patch.v1` JSON（含 `attach_dub_track` 原子操作），可直接喂给 `cutbridge patch` 或 `cutstudio` 无缝合轨；也可在[在线槽位拟合页](https://xixihhhh.github.io/revcut/dub-review-demo.html?lang=zh#dub-fit)一键本地预览和下载。

- **时长自适应拟合（`revcut fit`）**　对比每条译文配音（实测 WAV 或按语速估测时长）与原语言说话槽位，精确计算伸缩比 `ratio = dubDuration / slotDuration` 与是否侵入下一句缓冲间距（默认 `120 ms`）。严格分三级：**绿（`≤1.05x`）**保持原速或仅微调；**黄（`1.05x–1.25x`）**通过链式无变调 FFmpeg `atempo`（严格约束在 `0.85x–1.25x`）自动平滑拟合进原槽位并消除撞轨；**红（`>1.25x` 或严重撞轨）**明确标记 `needs_script_trim` 并给出建议删减字数/词数与目标秒数，**绝不粗暴加速成花栗鼠音**。加上 `--apply --out fitted` 即可实跑无变调 `atempo`、精准补齐静音与两遍 **`-16 LUFS`** 响度统一，输出可直接混入 M&E 轨道的 48 kHz 对齐 WAV 和 `fit-report.json`（也支持 `--slots slots.json` 独立台词表）。

- **混音**　传入从节目零点开始的单声道或立体声 M&E WAV。底轨会转为 48 kHz，过长裁尾，过短补静音，保存在 `_me/bed.wav`。原有 `zh.wav` 干声继续保留，每个语种还会写出 `zh/stem.wav` 与 `zh/mix.wav`。在确认的对白时窗前 20 毫秒开始平滑压低底轨，窗内降低 12 dB，之后用 120 毫秒恢复。超出 PCM 上限时饱和，并在 `clippedSamples` 记录数量。验证会用底轨和干声逐样重算，额外传入原始 `--me-track` 可核对转换后的底轨。
- **回写**　只接受已签回且构建完成的工程。目录或 Final Cut 包会附带音视频与字幕，单个 .otio、.fcpxml 或 .json 引用本地文件。默认只启用按名称排序的第一个语种，可通过 `--lang` 更改。切换时请一起切换声音与字幕轨。人工复核的位置会生成标记。OTIO 使用文字生成器，Final Cut 使用基础标题。请在目标软件中检查排版与帧取整。视觉清单需要绑定新版母片或指定本地 `--source`。
- **局部重配**　签回前运行 `revcut synthesize --plan plan.json --tts-adapter ./examples/tts/local-speech.mjs --translations words.json`。只处理未锁定的撤审句和新增句，已批准的自动沿用句会跳过。所有候选都需人工检查译文、声音和时间后再锁定签回。[适配器说明](examples/tts/README.md)包含离线夹具和签回流程。

## 先审字幕，再交录音

- 打开[离线审阅台](https://xixihhhh.github.io/revcut/?lang=zh)，选择项目文件夹。没有决议文件也能逐句选原录音、改译文、换工程内 WAV、调整时间。点击「锁定本句」保存该语种决议，处理完再导出确认计划。修改后需要重新确认。
- 只有旧版译文时用 `--subtitles-only`。SRT 句数和毫秒时窗仍需与旧版台词一致。没有关联媒体的工程可在手机上点「打开工程 → 纯字幕工程文件」，直接选项目 JSON。有媒体时请选整个文件夹。文字确认能导出字幕，不能批准配音或交付音轨。
- 可直接读取 [CutBridge](https://github.com/xixihhhh/cutbridge) 视觉清单和 `cutbridge.dialogues.v1` 台词表。跨镜显示的片段会合为一句。安装 CutBridge 0.6 或传入 `--cutbridge /path/to/dist/cli.js` 后，也能导入可读的剪映草稿、FCPXML、`.fcpxmld` 和 OTIO。
- [只读 PR 检查](action/README.md) 和[本地 MCP 服务](MCP.md) 都不会代替人审批。

```sh
revcut import --base old.fcpxmld --revised new.otio --track en=en.srt --subtitles-only
revcut plan --project project.json --out review.json
# 在审阅台中人工确认后，把 confirmed.json 与 project.json 放在一起
revcut export-srt --plan confirmed.json --lang en --out revised.en.srt
```

## 用 30 秒听出改版差异

打开[审阅台](https://xixihhhh.github.io/revcut/?lang=zh)，点「对比画面」，分别试听第 7 句的新旧录音。画面相同，九折变成了八折，原译文和配音都必须撤审。接着试听缩短 0.6 秒的第 4 句，再给两句「谢谢」配对。原第 3 句保留了人工锁定的修订。

示例包含中文、英文、日语共 27 条录音，其中 **15 条可自动复用，12 条待复核**。这是示例工程的实测数量，不能直接推算实际工时。两份无声母片分别为 22 秒和 19.4 秒，分句 WAV 使用本地合成语音。[查看素材说明](examples/course/README.md)。

| 改动 | 计划动作 | 处理结果 |
| --- | --- | --- |
| 删除两秒片头或移动镜头 | `AUTO_REMAP` | 译文、原 WAV、历史和分项审批随时间线移动 |
| 金额、折扣、日期、角色、否定词或其他台词变化 | `REVOKE_APPROVAL` | 撤销原审批，保留原始证据 |
| 镜头缩短、淡入淡出或相邻区间挤占时长 | `TIMING_CONFLICT` | 保留原候选，显示精确超长时间，可以短译、借空白或重录 |
| 无稳定身份的重复台词 | `AMBIGUOUS_CONFLICT` | 保留两份候选及人工修改记录，由人选择 |
| 新增或删除台词 | `ADD_REQUIRED` / `ORPHAN_ARCHIVED` | 新句需配音，删除的人工成果仍在计划里 |
| 人工锁定 | `lockedByHuman` | 重跑和智能体提议不能替换锁定的录音与决议 |

## 命令行开箱

准备 Node.js 22.14 或更高版本，并让命令行能够找到 FFmpeg 和 ffprobe。以下命令从指定版本的发布包创建示例目录。

```sh
npx -y --package https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz revcut demo
```

长期使用可以安装[发布包](https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz)，或使用单独维护的 [Homebrew tap](https://github.com/xixihhhh/homebrew-tap)。

```sh
npm install --global https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz
revcut --version
```

```sh
brew install xixihhhh/tap/revcut
```

先看 `plan.json` 和 `plan.md`，核对示例提议 `decisions.json`。确认时请填写实际复核人姓名。

```sh
cd revcut-demo
revcut plan --plan plan.json --decisions decisions.json --confirm "课程编辑" --out confirmed.json
revcut apply --plan confirmed.json --out delivery
revcut verify --plan confirmed.json --out delivery
revcut export-manifest --plan confirmed.json --lang en --out shot-manifest.json
```

也可以在审阅台中打开工程文件夹，逐项复核，点「锁定并确认」。把导出的 `confirmed.json` 放在 `project.json` 旁边，从 `apply` 开始执行。只想跑通内置样例和预置决议时，可用 `revcut demo --out another-demo --confirm "课程编辑"` 一次生成三条音轨。

每种语言输出一个单声道 48 kHz PCM WAV 和一个 SRT，另有 `verification.json`。新版本逐句读取录音并按绝对采样点写入连续音轨，用静音补齐留白。需要变更采样率或声道时调用 FFmpeg。[压力测试](scripts/stress-course.py) 在文件句柄硬上限为 256 时，逐样本核对 30 分钟、600 句课程的全部 86,400,000 个采样点。校验会重新读取字幕、探测音轨总时长，逐句比较声能、原录音采样和句间静音。请保留原工程和录音以备复验。构建失败不会交付半成品，重跑时请使用新的输出路径。

## 导入自己的素材

参考 [JSON Schema](src/spec/project.schema.json) 和[完整工程](examples/course/project.json)。也可以直接导入两版 shot-manifest v1.0 清单、与旧母片对齐的各语种 SRT 和分句 PCM WAV。

```sh
revcut import --base v1.shot-manifest.json --revised v2.shot-manifest.json \
  --track en=en.srt --track ja=ja.srt --wav-dir . --project project.json
revcut plan --project project.json --out review.json
```

录音放在工程内的 `en/KEY.wav` 和 `ja/KEY.wav`。导入默认未审。仅在已有素材全部通过分项审批时使用 `--approved`，混合状态请逐项填写审批、版本和人工锁。母片也可直接使用 SRT，句子键名为 `line-1`、`line-2` 等。缺少源区间时，导出清单需传 `--source path/to/master.mp4`。

- 自动沿用依赖稳定台词 ID 或唯一匹配的源区间。仅有相似台词或时间位置时会要求人工决议。暂不从压平的 MP4 推算原剪辑工程。
- 时间使用微秒整数的左闭右开区间。可用时长受淡入淡出和邻句约束。输入支持单声道或双声道 16 位 PCM WAV，每种语言合成一条无重叠的对白轨。
- 计划逐句记录 `reasonCode` 和 `evidence`。用 `--out -` 只输出 JSON。每个阻断项都需要[人工决议](examples/course/decisions.json)。网页可直接从已选文件夹中挑选候选录音和保存人工选择。
- 两版时间线和完整工程各有摘要。可加 `media.path` 和 `media.sha256` 绑定母片实物。每次合成都重新核对计划。摘要负责识别变动，复核人身份由填写者声明，请把可信原件纳入版本管理。
- 清单导出包含 `source_tool=revcut`、原素材区间、成片绝对时间字幕和每镜审批来源。编辑器可能要求重新关联本地素材。清单面向对白镜头，未覆盖任意特效、转场和完整剪辑轨道。

## MCP 与智能体

通过标准输入输出启动服务。没有指定 `--project` 时只提供示例。

```json
{
  "mcpServers": {
    "revcut": {
      "command": "revcut",
      "args": ["mcp", "--project", "/absolute/path/project.json"]
    }
  }
}
```

`revcut_plan` 返回计划，`revcut_explain` 解释某条录音的判断依据，`revcut_propose_shorter` 只接收未锁定时长冲突的短译建议，`plan_isochronous_dub` 评估多语配音相对原说话槽位的伸缩比、缓冲撞轨、无变调 `atempo` 链及超长台词删减建议，`export_timeline_patch` 将拟合结果确定性编译为标准 `cutbridge.timeline-patch.v1` JSON（含 `attach_dub_track` 与红牌待修标记）。5 个只读工具全部带有完整 MCP 2026 布尔 annotations。加上 `--plan confirmed.json` 可查看已锁定的决议。服务不写文件、不审批、不合成，也不调用付费模型。详见 [Agent Skill](skills/revcut/SKILL.md) 和[安全说明](SECURITY.md)。

## 开发与验证

```sh
npm ci
npm run check
npm run browser
```

浏览器验收需要本地 Google Chrome。离线构建与媒体样例详见[贡献指南](CONTRIBUTING.md)。项目使用 [MIT 许可](LICENSE)。
