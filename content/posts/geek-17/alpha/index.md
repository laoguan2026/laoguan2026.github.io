---
title: "Alpha#｜极客大挑战 WP"
date: "2026-12-12T00:00:00+08:00"
draft: false
summary: "第十七届极客大挑战 Pwn / Week2，Alpha# 解题记录。"
description: "第十七届极客大挑战 · Pwn / Week2"
author: "Shamirsol / Stimecho"
categories: ["日常学习"]
tags: ["CTF", "Pwn", "极客大挑战"]
competition: "geek-17"
competition_order: 6
challenge: "Alpha#"
discipline: "Pwn"
week: "Week2"
ShowToc: true
ShowPostNavLinks: true
---

这题太有意思了，写完觉得很有趣

这题不需要exp，输入两个神秘数字即可，怎么知道要输两个神秘数字？输入什么数字？

看下面：

![Alpha# 解题截图 1](d56e27d9045c7a0cb3556bd6371b4378.png)

它会把board[n8]的值改为player也就是O，但是不检测n8的值是否大于board的大小，同时下图我们知道board数组的基址和computer的位置关系，也就是让n8等于-23就行了

n8 = 3 * (v2 - 1) + v1 - 1;所以让V2等于-7，V1等于2就行了，V1和V2是我们输入的棋盘位置，也就是我们可控的值。如此我们就把computer的值改成了player的值，人机下的是O，我下的也是O，棋局自己在胜利。

![Alpha# 解题截图 2](653f6e4f475da91c41cc828785ef5d7d.png)
