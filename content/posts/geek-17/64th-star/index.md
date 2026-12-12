---
title: "第六十四枚星符｜极客大挑战 WP"
date: "2026-12-12T00:00:00+08:00"
draft: false
summary: "第十七届极客大挑战 Reverse / Week1，第六十四枚星符 解题记录。"
description: "第十七届极客大挑战 · Reverse / Week1"
author: "Shamirsol / Stimecho"
categories: ["日常学习"]
tags: ["CTF", "Reverse", "极客大挑战"]
competition: "geek-17"
competition_order: 17
challenge: "第六十四枚星符"
discipline: "Reverse"
week: "Week1"
ShowToc: true
ShowPostNavLinks: true
---

我先输入了不同长度的字符串来看返回什么，然后我发现我输入的字节数和它返回的数据的字节数是一样的。然后我重复链接远程环境发现flag密文一直是56字符（四的倍数）而且一直带等号且内容都符合base加密密文特征（都是base64表里面有的东西），我猜这是个base64变表加密。然后56字符对应flag应该是41字节而根据base64相关性质想要对应出变表其实也不难

![第六十四枚星符 解题截图 1](9409366421790d7fc8cb2548fd95bc83.png)

然后把我的输入扔赛博厨子里面进行base正常表加密

![第六十四枚星符 解题截图 2](8b19a456cc3c1d7138dc0c3a6eafb0df.png)

比对得到变表：Ya0MKTwrsAmnSI5fzb34H+d6g/UlPVu??1?qh8piFxCce9?jvNZJoEXOQWR??B??，还是少东西，但是我不想再一一对应了，我投身概率，铤而走险了：

随心配齐：Ya0MKTwrsAmnSI5fzb34H+d6g/UlPVuDG1Lqh8piFxCce9kjvNZJoEXOQWRtyB27

![第六十四枚星符 解题截图 3](3013a7ccf041df92ab778cfe06a788a7.png)

噫，俺中咧!证明flag正确的方法就是提交之后分到手。
