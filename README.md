# LOFTER Helper Plus
> LOFTER 一键导出合集/单篇。支持 TXT/Markdown/HTML、日期筛选、API/页面解析切换、暂停/继续/取消、并发抓取、合集识别、关键词筛选、图片下载。

[![GreasyFork 一键安装](https://img.shields.io/badge/%E5%AE%89%E8%A3%85-GreasyFork%20%E4%B8%80%E9%94%AE-ff8200?style=for-the-badge&logo=greasyfork&logoColor=white)](https://greasyfork.org/zh-CN/scripts/597927-lofter-helper-plus)
[![GitHub 安装](https://img.shields.io/badge/%E5%AE%89%E8%A3%85-GitHub%20%E7%9B%B4%E9%93%BE-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/HloYemi/LOFTER-Helper-Plus/raw/main/LOFTER-Helper-Plus.user.js)
[![版本](https://img.shields.io/greasyfork/v/597927?label=%E7%89%88%E6%9C%AC&logo=greasyfork&logoColor=white&labelColor=670000&color=blue)](https://greasyfork.org/zh-CN/scripts/597927-lofter-helper-plus)
[![安装量](https://img.shields.io/greasyfork/dt/597927?label=%E5%AE%89%E8%A3%85%E9%87%8F&logo=greasyfork&logoColor=white&labelColor=670000&color=orange)](https://greasyfork.org/zh-CN/scripts/597927-lofter-helper-plus)

### 前置：安装脚本扩展

| 扩展 | 适用浏览器 | 获取地址 |
| --- | --- | --- |
| Tampermonkey（油猴） | Chrome / Edge / Firefox / Safari | [Chrome 应用商店](https://chrome.google.com/webstore/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) ・ [官网](https://www.tampermonkey.net/) |
| Violentmonkey（火猴） | Chrome / Edge / Firefox | [官网](https://violentmonkey.github.io/) |
| Userscripts | Chrome / Edge / Firefox / Safari | [官网](https://userscripts-mirror.org/) |

---


主要功能：

### 📖 LOFTER Helper Plus 主要功能介绍

#### 1. 灵活的导出范围
- **单篇导出**：在帖子详情页，点击橙黄色按钮，一键导出当前帖子。此处的数字1为图片数量。
<img width="698" height="169" alt="屏幕截图(534)" src="https://github.com/user-attachments/assets/15e3c156-3e5f-4928-9829-e2a6a0bed11b" />

- **作者全量导出**：在作者主页或归档页，点击橙黄色按钮，一键导出该作者的**所有合集**和**散章**。此处的数字182为帖子数量。
<img width="699" height="169" alt="屏幕截图(533)" src="https://github.com/user-attachments/assets/df512d21-c911-495f-b625-ece862b131f0" />
<img width="1898" height="507" alt="屏幕截图(532)" src="https://github.com/user-attachments/assets/803dc5d7-2700-4abd-893b-6496df618b1c" />

#### 2. 顺滑的交互设计 (UI)
- **作者名旁的导出按钮 `↓`**：
  - **短按**：直接按当前设置导出（帖子页导出本篇，主页导出全部）。
  - **长按**：呼出高级菜单（选择仅正文/仅图片，或直接打开设置面板）。
  <img width="646" height="843" alt="屏幕截图(535)" src="https://github.com/user-attachments/assets/a9b6f4ff-99c4-4998-a326-c79da1232543" />
  
- **可拖动悬浮球（FAB）**：收纳了设置、暂停、取消按钮，位置可自由拖动并记忆。
- <img width="297" height="511" alt="屏幕截图(537)" src="https://github.com/user-attachments/assets/5e3bc366-ddef-4541-a45d-ef2d708b9f9d" />

- **隐藏悬浮球**：如果觉得悬浮球碍眼，可以在设置中勾选隐藏。长按导出按钮即可随时重新呼出。
- **内置运行日志**：在设置面板底部，可以查看最近 5 条的任务执行记录。
- 导出过程中，随时可以**暂停/继续**，或者**中止任务**，避免误操作导致卡死或下载不需要的内容。
- 遇到抓取失败的文章，会自动进行一次重试。


#### 3.1 丰富的导出格式
- 支持 **TXT**、**Markdown**（带标题层级、引用和图片语法）、**HTML**（带精美样式和目录，支持图片 base64 内嵌）。
- 导出的正文会自动附带**原文地址**和**发布时间**。

#### 3.2 双模式抓取
- **API 模式（推荐）**：通过 LOFTER 官方接口直接获取数据，速度快、支持全量获取、支持日期筛选和关键词筛选。
- **页面解析模式**：如果 API 失效（如 Cookie 过期、接口变动），自动回退到模拟浏览器滚动收集网页链接，保证依然能导出。

#### 3.3 高级筛选功能
- 抓取前支持输入**关键词**（匹配标题、标签、合集名）。
- 支持**日期筛选**语法，例如：
  - `before:2020-01-01`（导出 2020 年之前的）
  - `after:2022`（导出 2022 年之后的）
  - `date:2020-06`（仅导出 2020 年 6 月的）

## ⚠️ 注意事项

- 本脚本依赖 LOFTER 的非公开 API，**官方更新后可能随时失效**。
- 请合理设置并发和延迟，不要高频请求，避免对 LOFTER 服务器造成压力。
- 图片下载可能因图床策略变化而失败，脚本会打印警告并跳过。
- 导出的所有内容版权归原作者所有，**请勿用于商业用途或二次传播**。
- Cookie 信息由浏览器自动携带，脚本不会上传任何数据。

---

## 📜 免责声明

本脚本仅供个人学习、研究及技术交流使用，不得用于任何商业用途或非法目的。

使用者应自觉遵守相关法律法规及 LOFTER 平台的服务条款。因使用本脚本产生的一切后果，由使用者自行承担，脚本作者不承担任何责任。

本脚本的编写与发布，不代表对 LOFTER 平台任何内容的授权或认可。所有下载内容的版权归原作者所有，请勿进行二次传播或商业利用。

---

## 🙏 致谢

- 原脚本作者：[Lumiarna](https://greasyfork.org/zh-CN/scripts/568674)（LOFTER Helper）
- API 调用思路参考：[SrakhiuMeow](https://github.com/SrakhiuMeow/lofter-getter)（lofter-getter）
- 修改与维护：[HloYemi/LOFTER-Helper-Plus](https://github.com/HloYemi/LOFTER-Helper-Plus)（本仓库）

---

## 📄 许可证

本项目采用 **MIT License**，详见 [LICENSE](./LICENSE) 文件。
