---
title: "ez_office｜极客大挑战 WP"
date: "2026-12-12T00:00:00+08:00"
draft: false
summary: "第十七届极客大挑战 Misc / Week1，ez_office 解题记录。"
description: "第十七届极客大挑战 · Misc / Week1"
author: "Shamirsol / Stimecho"
categories: ["日常学习"]
tags: ["CTF", "Misc", "极客大挑战"]
competition: "geek-17"
competition_order: 20
challenge: "ez_office"
discipline: "Misc"
week: "Week1"
ShowToc: true
ShowPostNavLinks: true
---

打开是这个，base64启动！！！

![ez_office 解题截图 1](ff78d6b0f6efacf2a70d7d47e5b1c329.png)

奇怪只有一半，这怎么办

![ez_office 解题截图 2](b11987a63cd77008366ecbc24927e9f5.png)

图片过大，肯定是压缩包，改为zip后找到了一个叫SYC-blind的图片，把它放到随波逐流里面，用watermark.h盲水印可出后半截flag

![ez_office 解题截图 3](b2f45797b3e8f124903e64800d9961cf.png)

最终flag为：SYC{w0rd_xmL_is_really_fun!}
