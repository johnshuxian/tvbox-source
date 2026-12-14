# 影窗点播订阅

本仓库 fork 自 [fswws/tvbox-source](https://github.com/fswws/tvbox-source)，在上游定时更新流程中增加影窗点播订阅。

在影窗的「播放设置」中导入：

```text
https://raw.githubusercontent.com/johnshuxian/tvbox-source/main/vod-yingchuang.json
```

订阅包含 `sources`（从 TVBox 候选配置和[站长资源站影视资源](https://www.zzzypro.com/#term-6)提取的 CMS 直连点播接口）和 `sites`（[XPTV 订阅](https://raw.githubusercontent.com/fangkuia/XPTV/refs/heads/main/VOD/XPTV.json)提供的 JS 规则以及本仓库维护的云播 TV、番茄酱影视、嘀嗒影视及热播之家规则）。Windows、macOS、Android 和 Android TV 支持 XPTV 规则；其他平台的支持情况以影窗说明为准。TVBox 的 JAR、DRPY 等规则不等同于 XPTV 规则，不会被当作影窗规则导入。

网站规则的开发、排查和验证步骤见 [XPTV 规则制作流程](xptv/README.md)。

## 更新方式

- GitHub Actions 按 `30 22 */3 * *` 定时运行，也可以在 Actions 中手动运行。按 UTC 的月份日期每三天触发，跨月不一定间隔 72 小时。
- `update_sources.py` 拉取 `sources.json` 中的 TVBox 候选配置，并提取所有成功读取的配置作为检测候选；候选清单由维护者手动维护。
- `probe-yingchuang.mjs` 读取影视导航的分类和各资源站详情，提取候选接口并与 TVBox 候选合并；CMS 接口按域名去重。每次更新先复检上次输出的 `sources`，即使本次候选不再包含旧地址，只要通过检测就继续保留。旧地址失效或遇到新域名时，优先检测综合接口，再尝试同域名的其他接口。通过搜索结果、详情和 HTTP(S) 播放地址检查后，再与指定的 XPTV 订阅一起生成 `vod-yingchuang.json`。去重时合并 `www` 与主域名，其他子域名分别保留；XPTV 规则单独检测。仅抓取影视分类，遇到导航或详情暂时不可用时使用 `zzzypro-candidates.json` 中的上次候选。
- XPTV 检测合并上游、本地维护的四条规则和上次订阅的 `sites`，按完整 `ext` 地址去重。下载后用 Acorn 检查 JS 语法和 `getConfig`、`getCards`、`search`、`getTracks`、`getPlayinfo` 的顶层声明或赋值。静态检查通过后在独立 QuickJS 环境中运行规则，限制内存、执行时间和请求数。网络只支持公网 IPv4 的标准 HTTP(S) 端口。
- 依次搜索“长安”“爱情”“龙”，最多抽查三部匹配影片，每部选择最多两条线路的首集，每条线路最多检查两个地址。任一地址通过即停止。HLS 检查主清单、子清单及首个分片，支持 AES-128 分片解密检查。MP4 只检查起始 128 KiB 内的文件头和容器标记。检测环境仅模拟部分影窗接口，不能代替客户端实播。
- 新规则必须通过媒体抽查才收录。旧规则连续三次定时检测明确失败后才移除。同一轮下载初检和重试均出现相同的 404、410 或语法错误时计一次失败。至少两部匹配影片均未取得有效分集、播放地址或媒体且没有请求异常，也计一次失败。网络异常、验证限制、接口不兼容、样本不足等标记为待确认。通过或定时检测待确认会清零连续失败次数，手动运行失败不累加。
- 报告的 `xptv` 逐条记录检测阶段、关键词、样本数、媒体格式、失败原因、连续失败次数 `failures` 和是否收录 `included`。保留报告供下次定时检测读取。
- `vod-yingchuang.report.json` 记录检测时间、各接口的结果和失败原因。`summary.previous` 和 `summary.retained` 分别表示上次的接口数和本次保留数。网络或关键词可能影响检测结果；通过检测不代表视频一定能播放。如果 XPTV 订阅获取失败或没有规则，脚本报错并保留上一次结果。

本地运行（需要 Python 3 和 Node.js 22）：

```bash
npm ci --ignore-scripts
python update_sources.py
node probe-yingchuang.mjs yingchuang-input.json vod-yingchuang.json
node --test probe-yingchuang.test.mjs xptv-fanqe.test.mjs xptv-smartplay.test.mjs xptv-dynamic.test.mjs
```

原上游生成的 `tvbox.json`、`live.json` 和直播列表仍供兼容的客户端使用，不属于影窗点播订阅。
