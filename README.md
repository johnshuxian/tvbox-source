# 影窗点播订阅

本仓库 fork 自 [fswws/tvbox-source](https://github.com/fswws/tvbox-source)，在上游定时更新流程中增加影窗点播订阅。

在影窗的「播放设置」中导入：

```text
https://raw.githubusercontent.com/johnshuxian/tvbox-source/main/vod-yingchuang.json
```

订阅包含 `sources`（CMS 直连点播接口）和 `sites`（原影窗订阅提供的 XPTV JS 规则）。Windows、macOS、Android 和 Android TV 支持 XPTV 规则；其他平台的支持情况以影窗说明为准。TVBox 的 JAR、DRPY 等规则不等同于 XPTV 规则，不会被当作影窗规则导入。

## 更新方式

- GitHub Actions 按 `30 22 */3 * *` 定时运行，也可以在 Actions 中手动运行。按 UTC 的月份日期每三天触发，跨月不一定间隔 72 小时。
- `update_sources.py` 拉取 `sources.json` 中的 TVBox 候选配置，并提取所有成功读取的配置作为检测候选；候选清单由维护者手动维护。
- `probe-yingchuang.mjs` 合并候选和影窗原订阅的 CMS 接口，检查搜索结果、详情和 HTTP(S) 播放地址，按地址去重后生成 `vod-yingchuang.json`。规则仅保留来自影窗原订阅的 XPTV 条目。
- `vod-yingchuang.report.json` 记录检测时间、各接口的结果和失败原因。网络或关键词可能影响检测结果；通过检测不代表视频一定能播放。如果所有 CMS 接口均未通过，脚本报错并保留上一次订阅。

本地运行（需要 Python 3 和 Node.js 22）：

```bash
npm ci --ignore-scripts
python update_sources.py
node probe-yingchuang.mjs yingchuang-input.json vod-yingchuang.json
node --test probe-yingchuang.test.mjs
```

原上游生成的 `tvbox.json`、`live.json` 和直播列表仍供兼容的客户端使用，不属于影窗点播订阅。
