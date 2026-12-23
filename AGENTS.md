# 拾光版本约定

日常功能、界面优化和问题修复只递增第二个点后的版本号，例如 0.8.0 → 0.8.1。只有涉及大框架的变更才考虑调整前两段。

发布时同步 package.json、package-lock.json 和 ui/releases.js。更新日志说明这一版的新功能和修复内容。

Windows 安装版更新使用GitHub Releases 上的签名清单，手动检查可回退至本机签名清单。单独测试安装包运行 npm run installer，生成 dist 目录下安装包和 latest.json，已安装用户在应用内更新。保留 .daylog-release 中受当前 Windows 用户保护的发布密钥和 lib/publisher.pem，不得将私钥放进安装包或提交仓库。
## 从 v0.8.4 开始的 GitHub 发布

项目独立仓库为 https://github.com/shanggyx/Daylog 。每次发版在 main 合入审核后的源代码和说明，保留已有版本和标签。清理提交中的个人数据、测试输出和凭据，使用 GitHub 隐私邮箱。
依次运行 npm test、node publish.cjs。后者从干净的 main 重新生成安装包与压缩包。检查 dist/releases/v版本号 下的 Windows 安装包、便携版 ZIP、源码 ZIP、Daylog-App 轻量更新 ZIP、签名清单和 SHA256SUMS.txt。然后用 node publish.cjs --publish 同步 main、v版本号 标签及对应公开 GitHub Release。核对远端提交、标签和附件，遇到分叉先检查，不做强制推送。Git 不提交二进制发布物。