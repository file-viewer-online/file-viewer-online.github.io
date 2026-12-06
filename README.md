# DropView — 本地多格式文件即拖即看工具

纯前端、零上传的轻量多格式文件阅读器，专为 GitHub Pages 静态托管打造。将文件拖入浏览器即可快速阅读，无需安装插件或配置后端服务。

## 支持格式

- **CSV / TSV / TAB**：自动识别分隔符（`,`、`Tab`、`;`、`|`）与中文编码（UTF-8 / GB18030 / GBK / UTF-16），支持虚拟滚动、列排序、拖拽调宽、全表搜索与行详情抽屉。
- **JSON / JSONL**：可折叠结构树与格式化源码双视图，支持搜索自动展开匹配路径、一键复制 JSONPath 或节点内容，兼容多行 JSONL/NDJSON。
- **LOG 日志**：自动识别 `FATAL / ERROR / WARN / INFO / DEBUG / TRACE`，堆栈续行随主日志归组，支持级别过滤、正则搜索、快速跳转上一条/下一条 `ERROR`，以及行内 JSON 点击展开。
- **Word (.docx / .doc)**：`.docx` 支持**阅读排版**（清爽自适应主题 + 左侧目录大纲）与**原版排版**（高保真纸张页面还原）双模式切换；旧版 `.doc` 提供尽力文本提取与提示。
- **Markdown (.md / .markdown)**：GFM 表格、任务列表、YAML Frontmatter 摘要卡片、代码语法高亮与一键复制、KaTeX 数学公式、左侧目录大纲定位。

## 本地开发

```bash
npm install
npm run dev
```

构建生产产物：

```bash
npm run build
```

## 一键部署到 GitHub Pages

本项目已内置相对路径配置（`base: './'`）与 GitHub Actions 自动部署工作流（[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)）：

1. 在 GitHub 创建一个新仓库，将代码推送到 `main` 分支；
2. 打开仓库的 **Settings → Pages**；
3. 在 **Build and deployment → Source** 中选择 **GitHub Actions**。

此后每次推送 `main` 分支，都会自动构建并发布到 `https://<你的用户名>.github.io/<仓库名>/`。
