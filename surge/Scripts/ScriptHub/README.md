# Surge 的 Script Hub 镜像

2026-12-30 从 [Script Hub 正式版](https://github.com/Script-Hub-Org/Script-Hub/tree/a9c513f46a40df5a4e08351d150dbabb73d037a5) 镜像。原作者包括 @小白脸、@xream、@keywos、@ckyb。上游许可见 [LICENSE](LICENSE)。

四个入口在本目录，转换生成的辅助脚本在 `scripts/`，网页图标在 `assets/`。打开 [Script Hub](https://script.hub/) 时需在 Surge 启用解锁合集、脚本和 MITM。

本地调整仅涉及内置资源路径、图标缓存和随机图标来源。用户填写的链接、待转换文件自带的链接和手动访问的上游文档按原地址打开。

- [可莉图标](https://github.com/luestr/IconResource/tree/173d41fe13f74590ab9449ee1ae1feb7be2f2b5b) 的索引改用本仓库的图片地址。图标集按 [CC BY-NC-SA 4.0](icons/LICENSE) 分享。
- Loon 和 Stash 输出的随机图标使用 [Toperlock 默认图标集](https://github.com/Toperlock/Quantumult/tree/02d6b4eed022541d88256e3924f4ce531a0e6913/icon/Doraemon)。仅供非商业学习，原作者及权利人保留图标权利。

## 自动同步

[Sync Script Hub](https://github.com/oo226/egern-config/actions/workflows/sync-script-hub.yml) 每小时检查一次正式版。当前镜像版本见 [UPSTREAM](UPSTREAM)。同步覆盖上游正式版的四个入口、转换辅助脚本、网页图标及许可，保留本地第三方图标集。内置资源使用本仓库地址。

主分支与 Surge 分支各自保留原有规则，Script Hub 入口按上游提交更新版本参数。任一校验失败时不发布新版本。
