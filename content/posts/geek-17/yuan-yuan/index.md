---
title: "！？原原？！｜极客大挑战 WP"
date: "2026-12-12T00:00:00+08:00"
draft: false
summary: "第十七届极客大挑战 Misc / Week1，！？原原？！ 解题记录。"
description: "第十七届极客大挑战 · Misc / Week1"
author: "Shamirsol / Stimecho"
categories: ["日常学习"]
tags: ["CTF", "Misc", "极客大挑战"]
competition: "geek-17"
competition_order: 18
challenge: "！？原原？！"
discipline: "Misc"
week: "Week1"
ShowToc: true
ShowPostNavLinks: true
---

换行符隐写题，扔linux里面cat -A challenge.text就可以看到换行符，

![！？原原？！ 解题截图 1](8446b56a9b11a230e4dac6dcff86f3e2.png)

使用我的超级手脑，我成功抄下来了二进制码，^M$是1，否则为0，放弃前六位的填充抄下来后是：

```python
01011001 01000011 01111011 01111001 00110010 01100001 01101110 01011111
01101100 01100001 01101001 01011111 00110110 01101001 01011111 00111001
01100101 01011111 01110111 01100001 01101110 01011111 01001111 01001111
01111101
```

也就是16进制的59437b7932616e5f6c61695f36695f39655f77616e5f4f4f7d

转化为flag：SYC{y2an_lai_6i_9e_wan_OO}

我咋知道前六位是填充？因为删到第六位才不是乱码
