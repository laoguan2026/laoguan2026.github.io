---
title: "Sign In｜极客大挑战 WP"
date: "2026-12-12T00:00:00+08:00"
draft: false
summary: "第十七届极客大挑战 Pwn / Week1，Sign In 解题记录。"
description: "第十七届极客大挑战 · Pwn / Week1"
author: "Shamirsol / Stimecho"
categories: ["日常学习"]
tags: ["CTF", "Pwn", "极客大挑战"]
competition: "geek-17"
competition_order: 1
challenge: "Sign In"
discipline: "Pwn"
week: "Week1"
ShowToc: true
ShowPostNavLinks: true
---

签到题，先开IDA分析一波：由此可知此为现时答题程序，满足非人解题要求后则会得到我们所求的flag。若要满足要求以超乎人类极限的时间内回答问题的条件，则需要exp来进行自动判断~~（或者就按 C0nvR3 说的别当入类了）~~，解题与输入答案，此程序分为三阶段。不同阶段限制的时间不同，出自第一阶段只有计算询问，第二阶段只有ask_string，第三阶段则会随机从ask_string与ask_arithmetic中选择，也就是说，此题考察我们的pwntools收发与python依要求实现功能的基础能力。

![Sign In 解题截图 1](98adc6ca3c0527807fe452f5f8219415.png)

如前文提到，我会尽量详细：

其一为正常的四则运算，读取后调用eval函数求值即可

其二为倒置字符串，str[-1]即可实现

其三为进行凯撒加密，很容易的凯撒板子

其四为交换大小写，大转小就是加32，小转大就是减32

![Sign In 解题截图 2](f66a1d0182d9b23d92aa4dc728610e89.png)

![Sign In 解题截图 3](c07eb7b80f09d8ceb819e0bddf007ea0.png)

![Sign In 解题截图 4](bfa9ed072274afc5bdb6c6b80615476b.png)

至此，这题已经没有什么好分析的东西了，让我们拉取flag吧：

```python
from pwn import *

def answer(buf):
    if b'Calculate' in buf:
        expr = buf.split(b'Calculate ')[-1].split(b':')[0]
        return str(eval(expr.decode())).encode()
    if b'Reverse the string' in buf:
        return buf.split(b"'")[1][::-1]
    if b'Swap the case' in buf:
        return buf.split(b"'")[1].swapcase()
    if b'Caesar shift' in buf:
        p = buf.split(b'Caesar shift ')[1]
        shift = int(p.split(b' on')[0])
        s = p.split(b"'")[1]
        out = bytearray()
        for ch in s:
            if 97 <= ch <= 122:
                out.append((ch - 97 + shift) % 26 + 97)
            elif 65 <= ch <= 90:
                out.append((ch - 65 + shift) % 26 + 65)
            else:
                out.append(ch)
        return bytes(out)
    return None

io = remote('nc1.ctfplus.cn', 49234)

buf = b''
while True:
    if b'Congratulations' in buf:
        break
    ans = answer(buf)
    if ans is not None:
        io.sendline(ans)
        buf = b''
        continue

io.interactive()
```

以上。
