# Shamirsσl 的博客

Hugo + PaperMod，部署在 GitHub Pages。首页是个人介绍、快照和树状经历；博客分为「日常学习」与「日常整活」。

## 本地预览

使用 Hugo 0.172.1。首次拉取仓库时同时拉取主题：

```powershell
git submodule update --init --recursive
hugo server --disableFastRender
```

浏览器打开终端显示的本地地址。正式构建：

```powershell
hugo --minify --gc
```

## 发一篇文章

```powershell
hugo new content posts/my-first-note.md
```

文章放在 `content/posts/`，在开头的设置中填写标题、摘要和分类：

```yaml
title: "文章标题"
date: 2026-12-12T12:00:00+08:00
draft: true
summary: "一句话说明这篇文章写什么。"
categories: ["日常学习"]
tags: ["Pwn"]
```

整活文章把分类改成 `日常整活`。写好以后将 `draft` 改成 `false`；草稿默认不会发布。预览草稿时使用 `hugo server -D`。

## 极客大挑战 WP 专辑

专辑入口为 `/ctf/geek-17/`，每道题作为一篇独立文章。博客主页只保留一个专辑入口，题解可从专辑、文章索引、标签和搜索中找到。

```powershell
hugo new content --kind writeup posts/geek-17-challenge-name.md
```

模板会准备题目环境、漏洞分析、利用思路、Exp 和复盘几个部分。保留 `competition: "geek-17"` 即可自动归档。`discipline` 填方向（Pwn、Reverse、Misc、Web），`week` 填周次（Week1、Week2、Week3），`competition_order` 控制专辑内顺序。专辑只统计已经发布的文章。

## 修改个人资料和图片

完整的发文、配图、标签和专辑操作见 [写作指南](写作指南.md)。

- 比赛成绩：`data/competitions.toml`，未确认的日期不填写。
- Earth Online 成就：`data/achievements.toml`。
- 个人介绍：`content/about.md` 与 `layouts/index.html` 的介绍区。
- 首屏落日照片：`assets/images/sunset.jpg`；分享预览图为 `static/images/hero-bg.jpg`。
- 树状经历：`layouts/_partials/life_tree.html`。
- 太阳中的个人信息：`data/sun.toml`；交互与日食时长：`assets/js/sun.js`。
- 颜色、比例和手机适配：`assets/css/extended/shamirsol.css`。

推送到 `main` 会触发仓库已有的 GitHub Pages 部署。设计改动应先在预览分支确认，再合入发布。
