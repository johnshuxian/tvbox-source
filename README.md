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
- XPTV 检测合并上游、本地维护的四条规则和上次订阅的 `sites`，按完整 `ext` 地址去重。下载后用 Acorn 检查 JS 语法和 `getConfig`、`getCards`、`search`、`getTracks`、`getPlayinfo` 的顶层声明或赋值。脚本不会执行第三方规则，无法据此判断搜索、选集或播放是否正常。
- 同一地址连续两次返回相同的 HTTP 404、410 或相同语法错误时剔除。超时、限流、返回网页或无法识别入口等情况标为待确认，保留旧规则和仓库维护的规则，暂不收录其他新规则。报告中的 `xptv` 逐条记录状态、错误和是否收录。
- `vod-yingchuang.report.json` 记录检测时间、各接口的结果和失败原因。`summary.previous` 和 `summary.retained` 分别表示上次的接口数和本次保留数。网络或关键词可能影响检测结果；通过检测不代表视频一定能播放。如果 XPTV 订阅获取失败或没有规则，脚本报错并保留上一次结果。

本地运行（需要 Python 3 和 Node.js 22）：

```bash
npm ci --ignore-scripts
python update_sources.py
node probe-yingchuang.mjs yingchuang-input.json vod-yingchuang.json
node --test probe-yingchuang.test.mjs xptv-fanqe.test.mjs xptv-smartplay.test.mjs
```

原上游生成的 `tvbox.json`、`live.json` 和直播列表仍供兼容的客户端使用，不属于影窗点播订阅。
