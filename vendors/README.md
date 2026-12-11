# vendors/ —— 第三方库（本地化副本）

本目录存放界面依赖的第三方库，全部以**本地副本**随工程分发，保证断网、内网、`file://`
双击打开的场景下都能正常渲染。运行时**不会向任何外部 CDN 发起请求**。

## echarts-5.6.0.min.js

| 项目 | 说明 |
|---|---|
| 名称 | Apache ECharts |
| 版本 | 5.6.0（压缩版） |
| 许可证 | Apache License 2.0 |
| 版权 | Copyright 2017-2024 The Apache Software Foundation（ECharts 由百度捐献给 Apache 基金会） |
| 用途 | `js/12-charts.js` 的图表浮层渲染；单文件版 `ReScrub-light.html` 已把该文件内容内联进 HTML |
| 文件大小 | 约 1.0 MB |

**为什么不用 CDN**：本项目定位是「拷到任意电脑双击即用」。CDN 依赖网络，离线或纯内网
环境会直接白屏，因此图表库必须随包分发。

**升级方式**：

1. 从官方发布页下载同系列新版本 `echarts.min.js`；
2. 覆盖本目录文件，并把文件名里的版本号一并改掉；
3. 同步替换 `ReScrub-light.html` 里内联的那一份（两份必须同版本，否则行为不一致）；
4. 运行 `bash test/ci.sh` 确认冒烟与断言仍全部通过。

**许可与分发**：Apache-2.0 全文见 https://www.apache.org/licenses/LICENSE-2.0 。
分发本工程时请保留库文件头部的版权与许可声明（当前压缩版未删减该声明）。

## 约定

本目录只放第三方库，不放项目自有代码；自有代码一律位于 `js/` 下，并遵守
「编号即加载顺序、只向后依赖」的约定（详见 `docs/project.md`）。
