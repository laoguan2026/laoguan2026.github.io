---
title: "Shamirsol的胡乱学堆"
date: "2026-12-27T00:00:00+08:00"
categories:
  - 日常学习
tags:
  - 堆
  - glibc
  - Pwn
  - CTF
  - 学习笔记
description: "这里我更偏向于学习一些概念和简单的流程作为后续深入学习漏洞的接口，所以会有浅薄甚至避免深入的部分，只是一个学习策略，如果不建议的话麻烦指出。哦对了，bin不是垃圾桶的意思。"
draft: false
---
## 堆（我自己的语言版）

这版我尽量按自己平时记笔记的口气来，不写成正式教材，更像自己把流程顺一遍。我目前还是先学正常流程和概念，把接口搭起来，复杂的源码细节先不急着卷；漏洞利用的想法也先攒在最后，等正常流程顺了再回头看。

范围是 64 位 x86-64 glibc 主堆的普通 `malloc` / `free` 主路径，默认值主要参照常见的 2.40 / 2.41 主线。目标版本不同的时候，以对应源码为准。

---

## 目录

1. 我先抓的两条主线
2. 堆、chunk、top 和大小
3. 普通 free：先把边界记录做对
4. 空闲管理结构：全局目录
5. free 路径分叉
6. tcache
7. fastbin
8. 普通 bins
9. 把 malloc 路径串起来
10. arena、配置和版本
11. 我自己容易混的点
12. 暂时不深入的地方
13. 先攒着的漏洞想法
14. 参考资料

---

## 1. 我先抓的两条主线

### 1.1 第一条：性能优先

学到现在，我最有收获的一个点是：**计算机里很多设计一开始都是性能优先。**

堆分配器特别明显。小块申请、释放最频繁，于是有 tcache、fastbin 两条快速路径；块经常刚释放就又被申请，于是先缓存起来，不立刻合并；空闲块多了不想一次次从头找，于是有大小类、bin、binmap、nextsize 跳表；大块使用频率相对低，所以 large bin 可以复杂一点，用查找换更紧凑的索引结构。

所以我现在看一个结构，会顺手想一下它到底在解决什么性能问题，把哪些工作推迟了，又牺牲了什么。这样比死记字段更容易串起来。

### 1.2 第二条：局部记录和全局记录

边界记录解决的是邻居之间的问题：

- 当前块能知道前一块是否空闲；
- 能通过 `prev_size` 找回前一块；
- 能判断后一块是否为空闲；
- 能把相邻块合成一个更大的块。

它是一套**局部**信息。

但 `malloc` 还要知道空闲块在哪里、有没有大小合适的、从哪里开始找。所以还需要一套**全局**目录：tcache、fastbin、普通 bins 的头指针和链表。

我现在把它记成：

> 边界记录解决“邻居能不能合并”，空闲管理结构解决“malloc 去哪里找空闲块”。一个偏局部，一个偏全局。

### 1.3 空闲管理的层级

```mermaid
flowchart LR
    M["空闲管理"] --> T["tcache<br/>每线程小块缓存"]
    M --> F["fastbin<br/>小块快速链"]
    M --> B["普通 bins"]
    M --> TOP["top<br/>剩余空间"]
    B --> U["unsorted"]
    B --> S["small"]
    B --> L["large"]

    classDef fast fill:#dbeafe,stroke:#2563eb,color:#1e3a8a;
    classDef normal fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef special fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    class T,F fast;
    class B,U,S,L normal;
    class M,TOP special;
```

这里先分清三个词：

- **chunk**：真正的一块内存；
- **bin / fastbin / tcache 槽位**：管理入口或者槽位；
- **arena**：分配器的管理状态集合。

tcache、fastbin 不是普通 bins 的一部分；top 也不是普通空闲链表里的节点。

> tips：后面看到“头指针”“入口”“链表”这些词，先想清楚它说的是管理结构，还是具体 chunk，不然很容易绕。

---

## 2. 堆、chunk、top 和大小

### 2.1 堆和 chunk

堆可以理解成分配器管理的一大片虚拟地址空间。程序需要内存时 `malloc`，不用时 `free`；分配器负责登记、切分、合并、复用。

chunk 是分配器管理内存的基本单元。chunk 无论在使用中还是空闲，都有自己的头部和大小。

```text
低地址                                        高地址
[ 头部 ][ 用户区 ][ 头部 ][ 用户区 ][ ... ][ top ]
```

我第一遍学的时候把初始堆想成一堆已经切好的小 chunk，其实不是。初始的剩余空间主要由一个 top chunk 表示；随着分配和合并，才形成各种边界和空闲块。把初始空间想成“一个很大的 top 待切”是个方便的模型，但不要理解成已经存在无数个小 chunk。

`malloc` 也不是每次都从 top 切。只要 tcache、fastbin 或普通 bins 里有合适块，就先复用这些块；top 是普通查找路径后面的剩余空间入口。

空间不够时，`malloc` 会通过 `sysmalloc` 向系统要更多内存；大请求还可能走独立 `mmap`。这一步这里先记高层。

### 2.2 chunk 的两种状态

一个 chunk 可以：

- 已经分给程序；
- 还没分给程序，放在某个空闲管理结构中。

“空闲”只说明使用权回到分配器手里，不说明：

- 内存被清零；
- 原来内容仍然可靠；
- 它永远待在一个固定 bin；
- 邻居已经合并。

空闲块会随着分配、合并、分类、整理在 tcache、fastbin、unsorted、small bin、large bin、top 之间移动，类别不是永久的。

### 2.3 chunk 布局和地址

```text
chunk 起点 S
+0x00  prev_size
+0x08  size（含标志位）
+0x10  user_data 起点 p
       空闲时这里可能被 fd / bk / next / key 等字段覆盖
```

64 位 glibc 里，`prev_size` 和 `size` 各 8 字节，头部共 `0x10` 字节。

```text
S = chunk 起点
p = S + 0x10 = user_data 起点
size 字段地址 = S + 0x08 = p - 0x08
下一个 chunk 起点 = S + T，不是 p + T
```

这里的 `T` 是去掉低 3 位标志后的 chunk 总大小。总大小包括：

- 本 chunk 的 `prev_size`；
- 本 chunk 的 `size`；
- 用户区；
- 对齐填充。

普通正在使用的非 mmap 块，用户可用大小是：

```text
T - 8
```

不是 `T - 0x10`。原因是用户区可以延伸到下一块 `prev_size` 的 8 字节。那 8 字节在下一块使用时是用户数据，在前一块空闲时又是 footer，这种共享是 glibc 节省空间的做法。

这里我已经踩过一次坑：**字段位置**和**字段指向的目标**不是一回事。比如 tcache 的 `next` 在 `p`，但它指向的是下一个 entry 的 `p`；fastbin 的 `fd` 也在 `p`，却指向下一个 chunk 的 `S`。

> tips：看到“在 p 处”先别直接理解成“目标就是 p”，要看它属于哪个结构。

### 2.4 size 的标志位

普通 64 位 chunk 的总大小按 `0x10` 对齐，所以真实总大小的低 4 位本来是 0。glibc 借了最低几位：

| 位 | 标志 | 含义 |
|---|---|---|
| bit0 | `PREV_INUSE` | 前一块是否正在使用 |
| bit1 | `IS_MMAPPED` | 是否为独立 mmap 块 |
| bit2 | `NON_MAIN_ARENA` | 是否属于非主分配区 |
| bit3 | 未使用 | 由 16 字节对齐保持为 0 |

```text
size 字段值 = T | 标志位
读取 T：把低 3 位清零
```

例如：

```text
0x31 → 去掉低 3 位 → 0x30
```

最高 3 位之外的那个 bit3 是 0，是因为 16 字节对齐本身就会让低位空出来，不是另一个标志。

### 2.5 malloc(n) 怎么算大小

64 位常见默认：

```text
T = max(0x20, 把 n + 8 向上取整到 0x10 的倍数)
```

例：

| 请求 n | n + 8 | 对齐后的 T |
|---:|---:|---:|
| `0x18` | `0x20` | `0x20` |
| `0x20` | `0x28` | `0x30` |
| `0x408` | `0x410` | `0x410` |
| `0x409` | `0x411` | `0x420` |

`0x20` 是最小 chunk 总大小 `MINSIZE`，所以没有总大小为 `0x10` 的普通 chunk。

### 2.6 16 字节对齐

常见 64 位 glibc 要求 `user_data` 首地址满足 16 字节对齐。

我觉得这主要是为了统一和性能：在 x86-64 System V ABI 下，最严格的标准类型对齐要求是 16 字节；`malloc` 返回的 `p` 必须适合存放任意普通类型。只要：

- chunk 头是 `0x10` 字节；
- chunk 起点和总大小都按 `0x10` 对齐；
- 下一个用户指针才能继续保持对齐；
- 低位也能空出来当标志位。

所以 `malloc(n)` 即使请求不是 16 的倍数，实际 chunk 总大小也会是 `0x10` 的倍数。

### 2.7 第一块、最高普通块和 top

按地址从低到高：

```text
低地址                                          高地址
[ 第一个普通块 A ][ 下一个块 B ][ ... ][ 最后一个普通块 C ][ top ]
```

- 第一个普通块 A：
  - 有完整的 `prev_size`、`size` 头部；
  - `PREV_INUSE = 1`，表示没有可向前合并的前块；
  - 它不是没有 `prev_size`，只是没有有效前驱；
  - 它自己的使用状态记录在下一块的 `PREV_INUSE` 里。

- 最后一个普通块 C：
  - 下一块通常是 top；
  - 如果后面没有普通块，top 仍然有头部，top 的 `PREV_INUSE` 描述 C 的状态；
  - 分配器通过 arena 的 `top` 指针知道 top 在哪里。

如果只有一个普通块：

```text
[ A ][ top ]
```

分配之前：

```text
[ top ]
```

从 top 分配时，从低地址端切出，top 起点向高地址移动；合并进 top 时，top 起点向低地址移动。

### 2.8 top 的特殊性

top 是一个 chunk，有头部和大小，但它和普通空闲块不同：

- 不挂在 tcache、fastbin、unsorted、small/large bin；
- 由 arena 的 `top` 指针定位；
- 是堆高地址端的剩余空间；
- 不通过 footer 记录到“下一块”，因为后面没有普通下一块；
- 普通 `malloc` 不会把 top 整块交给用户；
- top 不是普通 `malloc` 返回给程序的块，不能把 top 当普通用户块去 `free`；
- top 切分后的余块仍然是 top。

多个 arena 时，每个 arena 有自己的一份 `top`，所以可以同时存在多个 top chunk，分别位于各自管理的区域。一个 arena 只有一个当前 `top` 指针。

### 2.9 top 指针不是随便指一块就是 top

`arena.top` 只是一个指针字段。把某个地址写进 `top`，不会自动把一个普通 chunk 变成合法 top。

合法 top 至少要有：

- 位于对应管理区域的高地址端；
- 头部 `size` 与实际空间一致；
- 和前面普通块的边界关系正确；
- 不在普通 bins 中；
- 不与其它管理状态矛盾。

这一点我现在会特意记着：可以想到改 `top` 指针这个方向，但真正形成可利用状态还要满足很多结构约束。

### 2.10 mmap 块和边界

普通堆块有连续下一块（最后一个普通块后是 top）。独立 mmap 块不是主堆里的相邻结构，没有普通下一块。

所以：

- mmap 块头部带 `IS_MMAPPED`；
- `free` 释放已有块时，先看 `IS_MMAPPED`，走独立映射释放路径；
- 不走 tcache / fastbin / 普通 bins 的连续边界处理。

其它分配区的边界保护以后学 arena、多线程时再展开。

---

## 3. 普通 free：先把边界记录做对

### 3.1 每个块状态记在哪

每个块的 `size.PREV_INUSE` 描述的是**前一块**：

```text
当前块 B 的 PREV_INUSE
  1 → 前一块 A 正在使用
  0 → 前一块 A 空闲
```

所以：

- A 自己的使用状态不在 A 自己的 `PREV_INUSE` 里，而在 B 的 `PREV_INUSE` 里；
- 如果 A 是第一个普通块，A 的 `PREV_INUSE` 设为 1，表示前面没有可合并块；
- A 自身的使用状态仍由 B 或 top 描述；
- 第一个块的 `prev_size` 槽位存在，但没有有效前驱。

> tips：一个块自己的 `PREV_INUSE` 是给“当前块”描述“前一块”的，不是描述“我自己”的。这个第一次看很容易顺着字面理解反。

### 3.2 prev_size 什么时候有效

| 情况 | 当前块的 `prev_size` |
|---|---|
| 前一块正在使用 | 无效，不作为前块大小；那 8 字节可能属于前一块用户区 |
| 前一块空闲 | 有效，保存前一块的总大小 |

这不是浪费：

- 前一块使用时，它属于前一块用户区尾部；
- 前一块空闲时，它是 footer，能让当前块找回前一块。

### 3.3 footer

footer 是空闲块总大小在**下一块 `prev_size`** 中的副本：

- 不是新字段；
- 写在下一块头部第一个槽位；
- A 空闲时：B 的 `prev_size = A 的总大小`；
- A 再次被分配后：B 的 `prev_size` 不再作为 A 的 footer，A 用户区可以使用它。

### 3.4 free 的目的和它需要的信息

`free(p)` 的目的不是清空内存，而是告诉分配器：这块 chunk 的使用权到期了，可以重新参与管理。

分配器至少要知道：

- 要释放哪一块（由 `p` 找回 chunk）；
- 它的大小（自己的 `size`）；
- 下一块从哪里开始（由 `S + T` 得到）。

这里我草稿里曾经写错过一处：判断“后一块是否空闲”，不是看后一块自己的 `prev_size`，也不是看后一块自己的 `PREV_INUSE`。后一块自己的 `PREV_INUSE` 描述的是当前块。要看后一块 N 是否空闲，得看 N 后面那一块 M 的 `PREV_INUSE`；如果 N 紧邻 top，则 N 后面是 top，top 的 `PREV_INUSE` 仍然描述 N。

我现在最后记成：

> 判断前一块，看当前块的 `PREV_INUSE`；  
> 判断后一块，看后一块后面那一块的 `PREV_INUSE`；  
> 后一块自己的 `prev_size` 只是当前块 free 时写下的 footer，不是“后一块是否空闲”的标志。

### 3.5 普通路径最简单的 free

假设当前块 C 是普通主堆块，不是 mmap；前一块在使用；下一块仍在使用，且不是 top。

`free(C)` 在边界层会做：

1. 从 `p` 找回 `S`；
2. 读 `size` 得到 `T`；
3. 找到下一块 `N = S + T`；
4. 把 C 的总大小写到 N 的 `prev_size`；
5. 把 N 的 `size.PREV_INUSE` 清零；
6. 之后处理 C 的管理登记和相邻合并。

这一步只完成了“相邻块视角上 C 已空闲”的边界记录。它还没有：

- 把 C 放入空闲管理结构；
- 与前后空闲块合并；
- 更新旧的空闲管理记录。

记账分两层：先把边界状态改对，再处理管理结构。

如果走 tcache 或 fastbin 路径，这两步都会被推迟，边界记录不会按普通路径立即改。

如果下一块是 top，top 也有 `prev_size` 和 `size`，但还要遵守并入 top 的规则；top 不是普通空闲块。

如果 C 是 mmap 块，`IS_MMAPPED` 会让 `free` 走另一条路径，不找普通下一块。

### 3.6 什么时候需要合并

普通路径下，`free` 会检查前后是否已经有空闲块要合并。

合并的目的：

- 减少碎片；
- 形成更大的连续空闲区域；
- 让以后较大的 `malloc` 更容易找到空间。

合并只改边界和管理记录，不搬数据。相邻空闲区被当成一个整体，原来的中间边界头变成内部数据。

### 3.7 合并判断表

| 前一块 | 后一块 / top | 处理 |
|---|---|---|
| 正在使用 | 正在使用 | 不合并 |
| 空闲 | 正在使用 | 与前一块合并 |
| 正在使用 | 空闲 | 与后一块合并 |
| 空闲 | 空闲 | 三块一起合并 |
| 任意 | 下一块是 top | 并入 top |

判断前一块看当前块 `PREV_INUSE`；判断后一块看后一块后面那一块的 `PREV_INUSE`；如果后一块是 top，则单独按 top 处理。

### 3.8 只与前块 P 合并

```text
释放前：
[ P：空闲 ][ C：正在被 free ][ N：在用 ]

释放后：
[       P + C：合并块       ][ N：在用 ]
```

变化：

- P 的起点成为合并块起点；
- 合并后大小 = P 的总大小 + C 的总大小；
- P 原来的头还在，C 的头变成内部数据；
- C 的旧边界消失；
- 合并块 `PREV_INUSE` 沿用 P 原来的值；
- N 的 `prev_size` 改成合并后的总大小；
- N 的 `PREV_INUSE` 清零；
- P、C 不再作为两个独立空闲块登记，旧的 bin 记录要摘除/更新。

如果 P 之前属于某个 bin，合并时要把 P 从原 bin 摘除。P 在 large bin 时，还可能需要维护 `nextsize` 环。

### 3.9 只与后块 N 合并

```text
释放前：
[ C：正在被 free ][ N：空闲 ][ M：在用 ]

释放后：
[       C + N：合并块       ][ M：在用 ]
```

变化：

- 合并后起点仍是 C；
- 合并后大小 = C 的总大小 + N 的总大小；
- N 原来的头变成内部数据；
- C 的旧边界消失；
- C 的 `size` 改为合并后总大小；
- C 的 `PREV_INUSE` 沿用 C 原来的值；
- M 的 `prev_size` 改成合并后总大小；
- M 的 `PREV_INUSE` 本来就是 0（因为前一块 N 原本空闲），通常不需要改这一位；
- N 原本在某个 bin 时，合并前要把它从 bin 摘除；在 large bin 时还要处理 `nextsize`。

### 3.10 与前块 P、后块 N 同时合并

```text
释放前：
[ P：空闲 ][ C：正在被 free ][ N：空闲 ][ M：在用 ]

释放后：
[           P + C + N：合并块           ][ M：在用 ]
```

- 起点取 P；
- 总大小为三者总大小；
- P、N 的旧头都变成内部数据；
- P、N 原来的 bin 记录分别摘除；
- 最终只登记一个新块；
- M 的 `prev_size` 更新为合并后总大小；
- M 的 `PREV_INUSE` 保持 0。

### 3.11 与 top 合并

如果当前块紧邻 top，普通路径会把当前块（以及可能需要合并的前块）并入 top。

变化：

- 新 top 起点取合并块最早起点；
- 新 top 大小增加；
- 更新 arena 的 `top` 指针；
- 旧 top 的头变成内部数据；
- top 后面没有普通下一块，所以不需要给它写“下一块的 footer”；
- 合并后的剩余空间还是 top，不进入 bins；
- 旧的前块 P 如果原本在某个 bin，也要先从 bin 中摘除。

top split 后剩下的还是 top，不是 `last_remainder`，也不会放进普通 bin。

### 3.12 合并时的记账问题

合并前已经空闲的 P、N，原本在空闲管理结构里有记录。合并后：

- 新整体才是登记的空闲块；
- P、N 的独立性消失；
- P、N 的旧 bin 记录不能继续留着；
- 需要先把它们从原 bin 中摘除，再生成合并块，最后把新块登记到该去的地方。

如果不摘除旧记录，分配器后面可能仍然按旧节点访问已经被合并的空间，管理状态就不一致。

```mermaid
flowchart LR
    A["free(C) 发现 P/N 空闲"] --> B["从 P/N 所属 bin 摘除记录"]
    B --> C["合并新块并更新头部/边界/footer"]
    C --> D{"紧邻 top?"}
    D -->|"是"| T["并入 top"]
    D -->|"否"| BIN["登记到 unsorted 或 small bin"]

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef action fill:#15803d,color:#ffffff,stroke:#15803d;
    class A,D meta;
    class B,C,T,BIN action;
```

### 3.13 普通 free 的最终去向

| 条件 | 去向 |
|---|---|
| 紧邻 top | 并入 top |
| ≤2.40，合并后不紧邻 top | unsorted |
| 2.41+，合并后不紧邻 top 且是小块 | 直接进入对应 small bin |
| 2.41+，合并不紧邻 top 且是大块 | unsorted |
| split 产生的余块 | 仍进入 unsorted |
| fastbin 整理产生的块 | 先进入 unsorted 或 top |

2.41 的变化针对的是**普通路径释放、合并后最终产生的块**，不是所有产生的小块。split 余块、fastbin 整理产生的块仍然先走 unsorted。

> tips：这一块我觉得最容易记成“free 就是把块扔进 unsorted”。其实普通 free 是分段做的：先边界，再合并，最后才登记；tcache/fastbin 又是前面分走的快速路径。

---

## 4. 空闲管理结构：全局目录

### 4.1 为什么还要一套全局目录

前面学的边界记录，只解决相邻块之间的判断：

- 前一块是否空闲；
- 从哪找到前一块；
- 能不能把相邻块合并。

它是一个局部机制，不是所有空闲块的目录。

而 `malloc` 面对的问题是：分配器知道请求需要多大，但不知道空闲块都在哪里、哪块大小合适。

如果只靠边界记录沿着堆遍历，成本太高。于是分配器额外维护全局目录：空闲块在哪里、怎样连接、哪类大小去哪个入口找、有多少块等信息。

### 4.2 它至少记录什么

- 空闲块的起始位置；
- 空闲块多大（通常直接从自己的 `size` 读，不必再存一份）；
- 空闲块之间怎样连接；
- 管理结构入口在哪里；
- 某些结构还需要每类数量、容量、key 等辅助信息。

链接信息通常复用空闲块自己的 user_data 区域。因为块空闲后，原来的用户数据不再有效，分配器可以把开头几个字节改成链接信息。

所以：

> `free` 后不能保证 chunk 内容不变。user_data 开头可能被改写为 next/key/fd/bk 等字段，其余部分也不保证清零。

管理入口指针、数量、容量、bin 头等，放在分配器的管理状态或每线程 tcache 结构中，而不是放进每个块里。

### 4.3 bin、大小类、链表、cache

**bin** 可以理解成一个槽位或入口。它是管理结构位置，不是某个空闲块本身。

当 bin 里有多个块时，用链接把它们串起来。真正被连接的节点是空闲 chunk，链接字段写在空闲 chunk 的 user_data 中，入口指针保存在管理状态里。

**大小类**是把大小相近的块分在同一类。对小块而言，常常是一个大小类对应一个精确大小；对 large 而言，一个类对应一段大小范围。

**cache** 在堆分配器里不是 CPU 缓存，而是分配器自己准备的小型缓存池，例如 tcache。

> tips：bin、大小类、链表、cache 这四个词经常混着用。bin 更像“格子/入口”，大小类是“按什么标准分格”，链表是“格子里块怎么串”，cache 是“快速复用池”。

### 4.4 大小类、bin、链表的层次

```mermaid
flowchart LR
    A["大小类<br/>按 T 分组"] --> B["bin / 入口<br/>在 arena 或 tcache 结构里"]
    B --> C["空闲块 1"]
    C -->|"链接写在 p"| D["空闲块 2"]
    D -->|"链接"| E["..."]

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef chunk fill:#15803d,color:#ffffff,stroke:#15803d;
    class A,B meta;
    class C,D,E chunk;
```

- bin 不是 chunk；
- bin 的入口指针不在 chunk 里；
- 被链接的节点是 chunk；
- 同一个结构里，节点的连接方式和字段布局可以不同。

### 4.5 空闲管理结构分类

- **tcache**：线程本地的小块缓存，按大小类分槽，每槽容量有限，优先于 fastbin/普通 bins；
- **fastbin**：arena 中的快速小块空闲链，按大小类分槽，单向链，延迟合并；
- **普通 bins**：unsorted、small、large；
- **top**：剩余空间，由 `top` 指针管理，是特殊块。

tcache、fastbin 不是普通 bins 的一部分；tcache 也不是 CPU cache。

### 4.6 块不会永远属于某一类

- 分配给程序后，不再属于空闲结构；
- 释放时可能先进 tcache/fastbin；
- 缓存满了或条件不满足，可能进入普通 bins；
- fastbin 整理后，可能进入 unsorted 或 top；
- 从 unsorted 扫描时，可能被分类到 small/large bin；
- 被再次 `malloc` 出去后，又离开空闲结构。

所以看某个块时，要先问它现在在哪个结构中，而不是只看它的历史。

### 4.7 arena

`arena` 是分配器管理区域内部的状态控制块（源码中对应 `malloc_state`，主分配区通常叫 `main_arena`）。它不是用户直接访问的普通数据块，也不是逐块记录所有 chunk 状态的表。

它保存：

- `top` 指针；
- `fastbinsY[]` 入口；
- `bins[]` 普通 bins 入口；
- `binmap`；
- `last_remainder`；
- 其它管理字段。

一个进程可以有多个 arena。线程分配时使用其中一个 arena；线程之间可能共享，也可能在不同时刻切换。每个 arena 有自己的 `top`、bins、fastbins 等管理状态；因此多个 arena 会有多个 top chunk。

线程的 tcache 是每线程一份，独立于 arena 的普通 bins/fastbin。一个线程的 tcache 不因为使用哪个 arena 而变成 arena 的字段。

### 4.8 我的小总结

```text
边界记录：相邻块之间的局部关系
    PREV_INUSE、prev_size、footer

空闲管理结构：分配器的全局目录
    tcache、fastbin、unsorted/small/large bins、top
```

一个空闲块可以同时拥有边界记录和空闲管理记录；它处于哪个结构、边界位怎么写、链字段是什么，取决于当前走的是哪条路径。

---

## 5. free 路径分叉

### 5.1 free 总览

```mermaid
flowchart LR
    A["free(p)"] --> B{"IS_MMAPPED?"}
    B -->|"是"| C["独立 mmap 释放路径"]
    B -->|"否"| D{"tcache 可用且未满?"}
    D -->|"是"| E["放入 tcache（暂不合并）"]
    D -->|"否"| F{"fastbin 适用?"}
    F -->|"是"| G["放入 fastbin（暂不合并）"]
    F -->|"否"| H["普通路径：合并并登记"]
    H --> I["2.41+ 小块：small bin<br/>其余：unsorted / top"]

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef fast fill:#15803d,color:#ffffff,stroke:#15803d;
    classDef special fill:#b45309,color:#ffffff,stroke:#b45309;
    class A,B,D,F meta;
    class C,E,G fast;
    class H,I special;
```

顺序：

```text
先找 chunk
→ IS_MMAPPED
→ tcache
→ fastbin
→ 普通路径
```

`free` 结束不代表数据被清空；它只完成所走路径的登记工作。普通路径的边界更新、合并、旧记录摘除和登记，都在后面的普通路径里完成。

### 5.2 mmap 块

- 释放已有块时，`free` 先看 `IS_MMAPPED`；
- 如果是 mmap 块，走独立映射释放路径；
- 不找普通下一块；
- 不进入 tcache/fastbin/普通 bins。

这是“释放已有块”时的判断。`malloc` 没有旧块可判断；它是通过 `sysmalloc` 在需要时选择 mmap，并在新 chunk 上设置 `IS_MMAPPED`。

### 5.3 tcache 路径

条件：

- 不是 mmap；
- tcache 可用；
- 块的 chunk 总大小在 tcache 范围；
- 对应大小类数量未满。

处理：

- 用大小类索引找到 `entries[idx]` 和 `counts[idx]`；
- 把块插到 `entries[idx]` 链表头；
- 写入 `next`（逻辑链接）和 `key`（较新版本）；
- `counts[idx]++`；
- 结束这条 free 路径。

这条路径暂时不做：

- 清下一块 `PREV_INUSE`；
- 写下一块的 `prev_size` footer；
- 合并相邻空闲块；
- 并入 top。

### 5.4 fastbin 路径

条件：

- 不是 mmap；
- tcache 没有接收（例如不在范围、槽位满、无 tcache）；
- chunk 总大小在 fastbin 范围；
- `global_max_fast` 允许。

处理：

- 用 `fastbin_index` 找到 `fastbinsY[idx]`；
- 把 chunk 插到链头；
- 写 `fd`；
- 结束 fastbin 路径。

同样不做普通边界更新和合并。fastbin 块会等到 `malloc_consolidate` 触发时，才重新走普通空闲管理和合并。

### 5.5 普通路径

普通路径才处理：

- 下一块的 footer；
- 下一块 `PREV_INUSE`；
- 前后空闲邻居合并；
- 旧 bin 记录摘除；
- 合并块登记到 top / unsorted / small bin。

### 5.6 free 之后的几个事实

- 内容不清零；
- 原用户指针不再代表有效数据区；
- user_data 开头可能被管理字段覆盖；
- 走 tcache/fastbin 时，边界仍可能显示“前一块在使用”；
- 合并后旧头变成内部数据；
- 合并不会移动数据；
- `free` 不会重新调用 `malloc`；
- 普通路径释放并不意味着马上被程序复用，要等之后的 `malloc`。

> tips：我草稿里曾经写“free 合并完重新走分配路径”，其实想表达的是“重新走空闲管理的登记路径”。合并后不会当场再 `malloc` 一次；真正的分配要等下一次调用。

---

## 6. tcache

### 6.1 位置和整体结构

- tcache 是每线程的小块缓存；
- 每个线程有 `tcache` 指针，指向自己的 `tcache_perthread_struct`；
- 这个结构按大小类保存 `counts[]` 和 `entries[]`；
- `entries[idx]` 是链表头，指向第一个 tcache entry 的 user_data 起点；
- 每个 entry 的 `next` 也在 user_data 起点 `p`；
- 默认常见 64 个大小类，每类最多 7 个；
- 默认覆盖到 chunk 总大小 `0x410`（请求最大约 `0x408`）；
- 不是 CPU cache；
- 不是普通 bins 的一部分。

```mermaid
flowchart LR
    T["线程中的 tcache 指针"] --> S["tcache_perthread_struct"]
    S --> C["counts[idx]"]
    S --> E["entries[idx]"]
    E --> A["entry 1（p）"]
    A -->|"next（逻辑）"| B["entry 2（p）"]

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef entry fill:#15803d,color:#ffffff,stroke:#15803d;
    class T,S,C,E meta;
    class A,B entry;
```

我现在的理解是：tcache 是一个机制，`tcache_perthread_struct` 是它的管理结构。这个结构只存一定数量的大小类，每个大小类里再存一定数量 chunk 的 user_data 首地址；chunk 自己的大小不是另存一份，而是从 chunk 的 `size` 字段直接读。

### 6.2 大小类索引

默认 64 位下：

```text
tcache idx = (T - 0x20) / 0x10
```

- `T` 是去掉标志位的 chunk 总大小；
- `0x20` 是最小 chunk 总大小；
- `0x10` 是大小类间隔；
- `idx` 从 0 起；
- 同一个类别的 `counts` 和 `entries` 用相同 `idx`。

| T | tcache idx |
|---:|---:|
| `0x20` | 0 |
| `0x30` | 1 |
| ... | ... |
| `0x410` | 63 |
| `0x420` | 64，超出默认 64 个槽位 |

tcache 的 idx 和 small bin 的 bins 数组下标不同：

```text
T = 0x20：tcache idx = 0，smallbin idx = 2
```

> tips：这里不要混“大小类编号”和“bins 数组下标”。tcache idx 从 0 起，fastbin idx 也从 0 起，但 smallbin 的 bins 下标从 2 起。

### 6.3 放入和取出

放入：

```text
old = entries[idx]
entry.next = old
entry.key = 版本对应的标记
entries[idx] = entry
counts[idx] += 1
```

取出：

```text
entry = entries[idx]
entries[idx] = entry.next
counts[idx] -= 1
clear key
return entry
```

逻辑上是 LIFO：插头、取头。

### 6.4 为什么是 LIFO

- 头部就是 `entries[idx]`，取旧头最快；
- 插入只需让新块指向旧头；
- 最近释放的块优先复用；
- 不需要遍历链表，也不用维护时间顺序。

tcache 操作的重点是快，所以它接受“最近释放先被用”的行为。

### 6.5 entry 字段和 safe-linking

现代 64 位 tcache entry：

```text
p+0x00  next
p+0x08  key
```

- `next` 逻辑目标：下一个 entry 的 user_data 起点；
- `entries[idx]` 是普通指针，指向第一个 entry 的 user_data 起点；
- `key` 不是 `bk`；
- safe-linking 从 2.32 起使用于 tcache/fastbin 这类单向链表；
- 对 tcache，`next` 位于 `p`，编码公式：

```text
stored_next = logical_next ^ (p >> 12)
logical_next = stored_next ^ (p >> 12)
```

- 最后一块的逻辑 next 为 NULL 时，内存中仍然存的是 `p >> 12`，不是 0；
- `entries[idx]` 头指针是普通指针，safe-linking 编码的是节点内的 `next`；
- key 不参与 safe-linking。

I mean：`next` 字段在 `p`，但这里 `p` 是 entry 的 user_data 起点，不是 chunk 起点；而它要指向的下一个目标也是 user_data 起点。这和 fastbin 的 `fd` 指向下一块 chunk 起点是两套规则。

### 6.6 key 的版本

key 用于 tcache 重复释放检测。

| 版本 | key 情况 |
|---|---|
| 2.26–2.28 | 无 key |
| 2.29–2.33 | key 通常指向 tcache 管理结构 |
| 2.34+ | key 是进程随机 `tcache_key` |

- 放进 tcache 时写入 key；
- 从 tcache 取出时清除/置无效：2.29–2.33 通常清为 NULL，2.34+ 通常清为 0；
- 判断某块是否还在 tcache 中，通常通过比较 key 与当前 tcache 的标记；
- 没有单独的“有效位”需要维护。

### 6.7 tcache 路径的边界行为

走 tcache 路径时：

- 不写下一块 footer；
- 不满下一块 `PREV_INUSE`；
- 不合并相邻块；
- 不并入 top；
- 当前 chunk 的 `size` 头部不变；
- 写 user_data 开头用于 next/key；
- 从相邻块边界看，它可能仍然显示为“前一块正在使用”；
- 逻辑上它在 tcache 中空闲，边界上却不一定表现为普通空闲。

取出时同样不做普通边界处理。取出后的块：

- 头部大小不变；
- 下一块 `PREV_INUSE` 未被该路径改动；
- 不做合并；
- 返回原来的 user_data 起点；
- user_data 开头可能残留 next/key，其他内容也可能有旧数据；
- 程序拿到后应自行初始化需要用的内容。

### 6.8 tcache 补填

`malloc` 从 fastbin / smallbin / unsorted 取块时，可能顺便补填 tcache。补填只针对当前请求大小类。

| 来源 | 原 victim | 补填方式 |
|---|---|---|
| fastbin | 从 head 取出的原头块 | 从 fastbin 头继续取同大小块，tcache_put 进 tcache |
| smallbin | 从 tail 取出的原尾块 | 从 smallbin 尾继续取同大小块，tcache_put 进 tcache |
| unsorted exact-fit | 扫描中正好匹配的块 | 若 tcache 有空位，先放入 tcache，继续扫描；最后可能从 tcache 返回 |

共同点：

- 需要 tcache 可用且有空位；
- 受每类容量限制；
- 补填使用 tcache 自己的 `next/key` 格式；
- tcache 的插入是头插；
- 普通 `malloc` 入口下，如果当前大小类已有 tcache 块，会先直接返回，所以能走到 fastbin/smallbin/unsorted 时，当前类 tcache 通常为空。

> tips：补填的目的不是“让查找 bin 变快”，bin 查找已经被索引和 binmap 决定了；补填是为了让以后同大小请求直接命中 tcache。补填和 `malloc_consolidate` 不是一回事。

### 6.9 fastbin → tcache 的顺序

假设 fastbin 中是：

```text
A → B → C
```

从 fastbin 头取 A，返回 A。

剩余 B、C 继续从 fastbin 头取，逐个 `tcache_put`：

```text
先放 B：tcache = B
再放 C：tcache = C → B
```

所以 tcache 中的顺序会因头插而反转。下一次同大小分配从 tcache 取时，先拿 C。

原 victim 仍然是 fastbin 头 A。

### 6.10 smallbin → tcache 的顺序

smallbin 插头取尾，取出的 victim 是较旧的尾部块；补填时继续从尾部取其他同大小块。

- 返回原 victim；
- 补填进 tcache 的块都来自同一个精确大小类；
- 其他 smallbin 不会被拿来补填；
- tcache 满或 smallbin 空时停止补填。

### 6.11 unsorted 中的 tcache 补填

unsorted 扫描到 exact-fit 块时：

```text
如果 tcache 有空位：
    放入 tcache
    return_cached = 1
    继续扫描
如果 tcache 已满：
    直接返回该块
```

扫描结束时：

- 如果 `return_cached == 1`，从 tcache 取一块返回；
- 如果从未补填，继续普通 bin 查找。

`return_cached` 是当前 `_int_malloc` 调用栈上的局部变量，不在 chunk、tcache 或 arena 中。

`tcache_unsorted_limit` 默认是 0（不限制）。在常见实现中，如果已经补填过，且 `tcache_unsorted_limit > 0`、局部计数超过限制，可能提前从 tcache 返回一块，不再扫完 unsorted。这个计数是本次调用内的节流计数，不是 tcache 当前数量；exact-fit 直接补填后 `continue` 的块在常见实现中不经过该计数器。

### 6.12 补填的动机

普通 `malloc` 一旦走到当前大小类的 fastbin/smallbin/unsorted，说明该类的 tcache 通常已空。分配器顺手把同大小块放进 tcache，可以让后续同大小请求更快命中，减少再次走 bin 查找。

so，可以在脑子里把它压成：

```text
当前请求先拿一个块
→ 剩下的同大小块顺手放进 tcache
→ 以后同大小请求优先命中 tcache
```

### 6.13 tcache 的特殊注意点

- 如果当前类 tcache 在 `malloc` 入口就已有块（包括已满），前面 tcache 阶段会直接返回，所以它不会走到 fastbin/smallbin；
- 因此，在正常 `malloc` 的 smallbin 路径上，“当前类 tcache 一开始就满”不是一个可能的进入条件；
- 在这条 smallbin 路径上，tcache 只可能在取出 victim 后的补填过程中被填满，然后停止补填；
- tcache 一开始为空，不代表它“不参与”；它仍会接收补填；
- 只有 tcache 不可用、关闭或版本没有 tcache 等情况下，才是不参与补填；
- tcache 补填与 `malloc_consolidate` 是两件事。

我草稿里曾经把“该大小类 tcache 已经满了”列成 tcache 不参与、所以走 smallbin 的情况之一，后来发现从正常 `malloc` 入口推理是矛盾的：如果已经满，tcache 阶段就会命中并直接返回。不是“满着走下去”，而是“走不到那里”。

### 6.14 tcache 与 smallbin 对比

| 对比项 | tcache | smallbin |
|---|---|---|
| 头保存在哪 | 每线程 `tcache_perthread_struct.entries[]` | arena 的 `bins[]` |
| 头指向 | entry 的 user_data 起点 | chunk 起点 |
| 链接字段 | 单向 `next` | 双向 `fd`/`bk` |
| `p+8` | `key` | `bk` |
| 顺序 | LIFO | FIFO |
| 数量控制 | `counts[idx]` | 无 per-bin 计数 |
| key | 有（版本相关） | 无 |
| 合并 | 延迟 | 普通空闲块可参与合并 |
| 指针编码 | next 可 safe-linking | fd/bk 不用 safe-linking |

### 6.15 tcache 小总结

```text
对象：每线程 tcache 管理结构 + entry
地址：entry 从 p 开始；entries[idx] 指向 entry 的 p
字段：next 在 p，key 在 p+8
指向：next 指向下一个 entry 的 p；LIFO；每类容量有限
```

---

## 7. fastbin

### 7.1 结构和位置

- fastbin 是一组按大小分槽的单向空闲链；
- 链表头在 arena 的 `fastbinsY[idx]`；
- 头指向 chunk 起点；
- 链接字段 `fd` 位于 `p`；
- `fd` 逻辑目标也是下一个 chunk 的起点；
- 没有 `bk`；
- 没有 per-bin 数量计数；
- 没有 tcache 那种每类固定 7 个的容量检查；
- 插头、取头，LIFO；
- 默认 tcache 可用且不满足时才会走到这里。

```mermaid
flowchart LR
    A["arena.fastbinsY[idx]"] --> B["chunk A 起点"]
    B -->|"p_A 处 fd"| C["chunk B 起点"]
    C -->|"fd"| N["..."]

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef chunk fill:#15803d,color:#ffffff,stroke:#15803d;
    class A meta;
    class B,C,N chunk;
```

### 7.2 索引

常见 64 位：

```text
fastbin_index(T) = (T >> 4) - 2
```

默认活跃大小类：

| T | fastbin idx |
|---:|---:|
| `0x20` | 0 |
| `0x30` | 1 |
| `0x40` | 2 |
| `0x50` | 3 |
| `0x60` | 4 |
| `0x70` | 5 |
| `0x80` | 6 |

默认范围是 chunk `0x20..0x80`，请求最大约 `0x78`：

```text
malloc(0x78) → T = 0x80 → 落在 fastbin 范围
malloc(0x80) → T = 0x90 → 超出默认 fastbin 范围
```

`fastbinsY` 数组可以保留更多槽位，但默认活跃类由 `global_max_fast` 控制。上述是默认值，可通过 `mxfast` 相关配置调整；如果配置为 0，fastbin 路径就相当于关闭/不适用。

### 7.3 放入和取出

放入：

```text
old = fastbinsY[idx]
p 处 fd = old（逻辑）
fastbinsY[idx] = chunk 起点
```

取出：

```text
victim = fastbinsY[idx]
fastbinsY[idx] = decode(victim->fd)
return victim + 0x10
```

- 头指向 chunk 起点；
- 返回给程序的是 `victim + 0x10`；
- 没有数量需要减少；
- LIFO。

### 7.4 fd 与 safe-linking

- fastbin 节点是 chunk 本身；
- `fd` 字段位于 `p`；
- `fd` 逻辑指向下一个 chunk 的起点，不是下一个的 user_data；
- 2.32+ 使用 safe-linking：

```text
stored_fd = logical_fd ^ (p >> 12)
logical_fd = stored_fd ^ (p >> 12)
```

- `fastbinsY[idx]` 头指针仍然是普通指针；
- fastbin 没有 key；
- 不要把 fastbin 的 `fd` 与 tcache 的 `next` 当成可以直接互相使用的链接：两者目标类型、头指针类型、key、安全编码都不同。

> tips：tcache 和 fastbin 都长在 `p` 开头，但一个是 user_data 指针，一个是 chunk 指针；加上 key、counts、safe-linking 目标不同，不能直接把整条链搬过去。

### 7.5 fastbin 的延迟合并

走 fastbin 路径时：

- 不写 footer；
- 不清下一块 `PREV_INUSE`；
- 不合并前后空闲块；
- 即使当前块紧邻 top，也不立即并入 top；
- 从边界看，它仍然可能显示为“前一块正在使用”。

它会等到后续触发 `malloc_consolidate` 时，才退出 fastbin、重新按普通空闲路径处理并合并。

### 7.6 fastbin 与 tcache 的补填

当 `malloc` 从 fastbin 取出 victim 后，若 tcache 对应当前大小类有空位：

- 继续从 fastbin 头取其他同大小块；
- 通过 tcache_put 放入 tcache；
- 直到 tcache 满或 fastbin 空；
- 返回原 fastbin 头 victim。

2.23 没有 tcache，取出 fastbin 块后不会补填；2.26 及之后有 tcache 的版本才可能出现这一步。

注意不能把 fastbin 整条链直接转成 tcache 链：

- fastbin 的 `fd` 指向 chunk 起点；
- tcache 的 `next` 指向 entry 的 user_data 起点；
- tcache 还要写 key、counts，受容量限制；
- 节点表示不同，只能逐个取下重新插入。

### 7.7 fastbin 什么时候整理

fastbin 不是每次 `malloc`/`free` 都整理。常见触发条件：

1. **大请求**：请求不在 smallbin 范围（默认约 `T >= 0x400`），且 arena 存在 fastbin 块时，在进入 unsorted 前整理；
2. **小块申请在 top 不够、准备扩展时**：若存在 fastbin，先整理后重试；
3. **释放大块**：默认被释放 chunk 大小达到 `0x10000` 且存在 fastbin 时整理；
4. 其它初始化、调参等少见场景。

释放大块触发整理的意义：大块释放常与内存回收有关；fastbin 中的小块若仍按“使用中”记账，会阻碍合并和 `systrim` 等回收。先把小块整理出来，才能让空闲区域和 top 反映真实情况。

常见实现中：

```text
trim_threshold 默认约 128 KiB
FASTBIN_CONSOLIDATION_THRESHOLD 默认为其一半，即 64 KiB
```

具体阈值以目标版本为准，但大块释放触发整理的行为是常见主线。

### 7.8 malloc_consolidate

```mermaid
flowchart LR
    T["触发条件满足<br/>大请求 / 小块需要整理 / 释放大块"] --> C["malloc_consolidate"]
    C --> F["遍历所有 fastbin<br/>逐个取出块"]
    F --> M["按普通规则检查前后块和 top"]
    M --> U["合并结果进入 unsorted"]
    M --> TOP["或并入 top"]

    classDef trigger fill:#b45309,color:#ffffff,stroke:#b45309;
    classDef action fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef output fill:#15803d,color:#ffffff,stroke:#15803d;
    class T trigger;
    class C,F,M action;
    class U,TOP output;
```

整理过程：

- 处理 arena 的**所有** fastbin，不只是当前大小类；
- 把 fastbin 块逐个取出；
- 按普通空闲规则检查前后块是否空闲、是否紧邻 top；
- 合并前后块和/或 top；
- 更新头部、footer、边界位；
- 未并入 top 的块进入 unsorted；
- 结束后所有 fastbin 链清空。

`malloc_consolidate` 不会：

- 碰 tcache；
- 把整理出的块直接放进 tcache；
- 再调用普通 free 把它们重新塞回 fastbin。

整理后的块可能在之后的普通 `malloc` 路径中，因 unsorted 或 smallbin 取块而补填进 tcache，但那是后续分配路径的行为，不是整理本身做的。

我一开始把“fastbin 把剩余块补进 tcache”也叫“整理”，后来分开了：向 tcache 补填是分配路径里的动作，不合并；`malloc_consolidate` 是整理 fastbin，会合并，结果去 unsorted/top，不碰 tcache。

### 7.9 fastbin 与普通路径的关系

- fastbin 是“先收着、不马上合并”的小块存放处；
- 普通 free 的边界更新和合并，fastbin 路径没做；
- fastbin 不是普通 bins；
- 被整理后，这些块重新回到普通空闲管理与合并流程；
- tcache 与 fastbin 的成员关系通常不重叠；
- 一个块通常只在一个结构里（除攻击思路外，不要按正常状态假设它同时属于两个结构）。

### 7.10 fastbin 小总结

```text
对象：arena.fastbinsY 槽位 + 多个 small chunk
地址：头指向 chunk 起点；fd 在 p；目标下一 chunk 起点
字段：fd；无 bk、无 count、无 key
指向：单向、LIFO；不立即合并；整理后进入 unsorted/top
```

---

## 8. 普通 bins

### 8.1 索引总览

```text
bins[0]：不使用
bins[1]：unsorted bin
bins[2..63]：small bins
bins[64..126]：large bins
```

- unsorted 每个 arena 一个；
- small bin 每个对应精确大小；
- large bin 每个对应一段大小范围；
- 这些都是普通 bins，使用双向链表；
- 普通 bins 的 `fd`/`bk` 不使用 safe-linking。

> tips：这一步我第一反应是“都是空闲块，分那么多类干嘛”。目的还是性能：小块用精确类直接找，大块按范围找，再用排序/跳表做 best-fit。

### 8.2 unsorted bin

#### 结构

- 双向循环链表；
- 哨兵头在 arena 的 `bins[1]`；
- `fd` 在 `p`，`bk` 在 `p+8`；
- 链接目标是 chunk 起点；
- 没有 per-bin 计数；
- 没有 key；
- 节点可以混合不同大小。

```mermaid
flowchart LR
    H["unsorted / small bin 哨兵头<br/>位于 arena"] -->|"fd"| A["空闲块 A"]
    A -->|"fd"| B["空闲块 B"]
    B -->|"fd"| H
    H -->|"bk"| B
    B -->|"bk"| A
    A -->|"bk"| H

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef chunk fill:#15803d,color:#ffffff,stroke:#15803d;
    class H meta;
    class A,B chunk;
```

这张图既是 unsorted 的结构，也是 small bin 的结构。差别是：

- unsorted 一个 arena 只有一个，块可混合大小；
- 每个 small bin 对应一个精确大小。

我之前看的时候还觉得 unsorted 和 smallbin 很像，确实很像：都是 arena 里的哨兵头双向环形链表，`fd`/`bk` 都在 `p`/`p+8`，目标都是 chunk 起点。主要区别是“装什么大小”和“作用”。

#### 插入和扫描顺序

- 新进入的块插在哨兵头后（`head.fd` 侧）；
- 扫描时从尾侧（`head.bk`）开始；
- 这就是 FIFO 的处理顺序；
- 先检查不代表一定先返回；块可能在检查后被分类或补填。

#### 新块插入

```text
old_first = head.fd
new.fd = old_first
new.bk = head
old_first.bk = new
head.fd = new
```

链表原本为空时：

```text
new.fd = head
new.bk = head
head.fd = new
head.bk = new
```

#### unsorted 扫描

从 `head.bk` 的最旧块开始，每次：

1. 取下 victim；
2. 看 `size == nb`：
   - 相等：可能直接使用；有 tcache 且有空位时可能先补填 tcache；
   - 不相等：按大小分类到 small 或 large bin；
3. 特殊 `last_remainder` 条件满足时直接切分；
4. 继续处理下一个旧块；
5. 若未找到，进入后续 bin 查找。

unsorted 不按大小排序；它是一个临时暂存区。因此：

- 扫描时有可能在正式分类前就给每个块一次被使用的机会；
- 扫描顺序按进入顺序，避免旧块长期滞留；
- 分类后块离开 unsorted，进入 small/large bin；
- exact-fit 块可能被 tcache 补填；
- `last_remainder` 可以在此被特殊切分。

#### unsorted 的进入来源

- ≤2.40：普通 free 合并后，未紧邻 top 的块；
- 2.41+：大块普通 free 合并后仍进 unsorted；
- split 产生的余块；
- fastbin 整理产生的块；
- 2.41+ 小块普通 free 合并后可直接进 small bin，不经过 unsorted。

#### unsorted 的 tcache 补填

扫描到 exact-fit 时：

- tcache 有空位：先放入 tcache，设 `return_cached=1`，继续扫描；
- tcache 已满：直接返回该块；
- 扫描结束：如果补填过，从 tcache 取一块返回；否则继续普通 bin 查找。

`return_cached` 是 `_int_malloc` 当前调用的局部变量。  
`tcache_unsorted_limit` 默认 0，表示不提前停止；设置非零值时可能提前从 tcache 返回。  
`tcache_unsorted_count` 是本次调用内的局部节流计数，不是 tcache 当前数量。

> tips：unsorted 不是“按大小排好的 bin”，它是一个暂存区。扫描的时候会顺手做 tcache 补填和分类；它给每个块一次在正式分类前被使用的机会。

### 8.3 small bin

#### 索引和范围

默认 64 位：

```text
smallbin_index(T) = T >> 4
```

- `T < 0x400` 属于 smallbin 范围；
- `T = 0x20` 对应索引 2；
- `T = 0x3F0` 对应索引 63；
- 共 62 个 small bin；
- 每个 small bin 只对应一个精确 chunk 大小；
- `T = 0x400` 起进入 largebin 范围。

不要混：

- tcache idx 从 0 起；
- small bin 的索引是 bins 数组下标，从 2 起；
- 同一个块在 tcache 和 smallbin 中编号不同；
- tcache 和 fastbin 在重叠范围上的数值下标可能相同，但不是同一个数组。

#### 结构和顺序

- 双向循环链表；
- 哨兵头在 arena；
- `fd`/`bk` 在 `p`/`p+8`；
- 链接目标是 chunk 起点；
- 插头、取尾，FIFO；
- 同 bin 内所有块大小相同；
- 不需要在 bin 内按大小排序；
- 不直接做 split：取到的块大小正好匹配请求。

#### 来源

- 从 unsorted 扫描分类；
- 2.41+ 普通释放并合并后的小块可直接进入；
- split 余块或 fastbin 整理产生的块仍先进入 unsorted，之后再归类。

#### smallbin 取块

正常顺序下：

```text
tcache
→ fastbin（若当前请求在 fastbin 范围）
→ smallbin（精确）
→ unsorted
→ 更大的 bins / top
```

因此，对于与 fastbin 重叠的小块大小，走到 smallbin 时，当前精确 fastbin 类已经为空。这里只要求“当前类 fastbin”为空，不要求所有 fastbin 都空。

进入 smallbin 时，当前大小类 tcache 在正常 `malloc` 入口下通常为空：

- 如果 tcache 有块，会在前面直接返回；
- 所以这里可以为 tcache 补填；
- smallbin 取出 victim 后，可能继续从尾取其他同大小块补进 tcache；
- 返回原 victim；
- 补填受 tcache 容量限制；
- tcache 满或 smallbin 空时停止；
- 若 tcache 不可用、关闭或没有 tcache，则不补填。

一个精确注意点：

> 正常路径中，smallbin 入口不会遇到“当前类 tcache 一开始就满”。如果已经满，tcache 阶段会直接返回；在这条 smallbin 路径上，只可能在取出 victim 后的补填过程中变满。

#### 与 fastbin 的 tcache 补填对比

| 对比项 | fastbin → tcache | smallbin → tcache |
|---|---|---|
| 原 victim 来源 | 头（较新） | 尾（较旧） |
| 源链表 | 单向 | 双向 |
| 摘除操作 | 改头/fd | 同时改 fd/bk |
| 目标 | chunk 起点 | chunk 起点 |
| safe-linking | fd 编码 | fd/bk 不编码 |
| 源顺序 | LIFO | FIFO |
| tcache 插入 | 头插 | 头插 |
| 返回 victim | 原 fastbin 头 | 原 smallbin 尾 |

### 8.4 large bin

#### 范围和索引

- 覆盖 `T >= 0x400`；
- 每个 large bin 覆盖一段大小范围，而不是精确大小；
- 索引范围 64..126；
- 64 号 large bin 常见覆盖 `0x400..0x430`；
- 范围随大小增长逐渐变宽；
- 126 号作为大块兜底；
- 0x400、0x410 这类大小可能先被 tcache 拦截；tcache 未命中时才走 large bin；
- large bin 是普通 bins 的一部分，不是 tcache/fastbin。

精确索引公式只在后面“容易混的点”里给一份查阅表；我自己的记法是：

```text
T >= 0x400
idx 64 起
范围越往后越宽
126 兜底
```

#### 主链和 nextsize 链

large bin 有两套链接关系：

1. **主链**：`fd` / `bk`，包含所有块，按大小有序；
2. **nextsize 环**：`fd_nextsize` / `bk_nextsize`，连接不同大小的代表块，用来跳过同尺寸的重复块。

在常见实现中，主链的 `head.fd` 侧是较大尺寸，`head.bk` 侧是较小尺寸；同尺寸块相邻。nextsize 代表块之间也按大小关系成环。具体遍历起点和方向属于实现细节，best-fit 目标不变。

字段位置：

```text
p+0x00  fd
p+0x08  bk
p+0x10  fd_nextsize
p+0x18  bk_nextsize
```

- 主链和 nextsize 链的指针目标都是 chunk 起点；
- 它们不使用 safe-linking；
- 同尺寸块在主链中相邻；
- 通常每个实际出现过的尺寸选一个代表块参与 nextsize 环；
- 不是每个同尺寸块都参与；
- 非代表块的 nextsize 字段可能无意义或失效；
- nextsize 环用于找到满足请求的最小尺寸，提升 best-fit 查找效率。

```mermaid
flowchart LR
    H["largebin[idx] 哨兵头"] -->|"fd"| A1["尺寸 A 代表块"]
    A1 -->|"fd"| A2["同尺寸 A 的其他块"]
    A2 -->|"fd"| B1["尺寸 B 代表块"]
    B1 -->|"fd"| H
    A1 -.->|"nextsize 环"| B1

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef rep fill:#15803d,color:#ffffff,stroke:#15803d;
    classDef other fill:#b45309,color:#ffffff,stroke:#b45309;
    class H meta;
    class A1,B1 rep;
    class A2 other;
```

我一直觉得 nextsize 这个设计很“性能优先”：主链已经按大小排了，但同尺寸可能有多个块，于是再搞一条只连接不同尺寸代表块的环，找 best-fit 的时候就能跳掉同尺寸重复节点。它连接的是当前 bin 中实际出现过的尺寸，不是每个理论大小都来一个代表。

#### 从 unsorted 进入 large bin

- 普通 free 的大块先进入 unsorted（2.41 也如此）；
- unsorted 扫描时按大小分到对应 large bin；
- 进入 large bin 时要维护主链按大小有序；
- 同尺寸块相邻；
- nextsize 代表关系也要维护；
- 普通释放不会直接进入 large bin。

#### 从 large bin 取块：best-fit

目标：找到大小至少为 `nb` 的块中，尽可能小的那个。

- 通过 `largebin_index` 定位范围；
- 当前 large bin 中若有合适块，用大小有序主链和 nextsize 找到最小合适尺寸；
- 当前 bin 无合适块时，用 `binmap` 找下一个非空 bin；
- 选中 victim 后，先摘除；
- 若 victim 比请求大，再可能切分。

large bin 是有序查找，所以比 tcache/fastbin/smallbin 的直接取块慢；但它用一个固定数量的 bin 覆盖极宽的大小范围，用查找换管理结构规模上的节省。`nextsize` 跳表和 `binmap` 都在降低这个查找成本。

#### 摘除 victim

- 从主链摘除：更新前后节点的 `fd`/`bk`；
- 如果 victim 是某个尺寸的代表块：
  - 如果同尺寸还有块，可能需要让其他同尺寸块接替代表位置；
  - 如果该尺寸只剩它一个，就从 nextsize 环中移除；
- 选择同尺寸块时，常见实现会尽量避开代表块，以减少 nextsize 重排；
- bin 变空时更新 `binmap`；
- 摘除后 victim 不再属于 large bin。

#### 比较大小、切分、余块

设 victim 总大小 `S`，请求规范化大小 `nb`：

- `S == nb`：整块使用，不切分；
- `S > nb` 且 `S - nb < MINSIZE`：整块使用，不切分；
- `S - nb >= MINSIZE`：切分。

切分时：

```text
切分前：
[                  victim：S                  ]

切分后：
[      给请求的 nb       ][      余块 S - nb       ]
```

- victim 起点不变；
- victim 大小改为 `nb`，标记为已使用；
- 余块起点 = `victim + nb`；
- 余块大小 = `S - nb`；
- 余块写入新 chunk 头；
- 更新 footer 和边界；
- 余块进入 unsorted；
- 如果当前请求 `nb` 属于 smallbin 范围，则把余块设为新的 `last_remainder`；
- 如果当前请求属于 largebin 范围，则余块进 unsorted，但不更新 `last_remainder`；
- 余块不是直接进入 small/large bin；
- 如果余块进入 large bin 范围，在它位于 unsorted 时，nextsize 字段先不参与大 bin 的跳表。

注意：large bin 切分本身并不是“最后才用”的罕见特例。对大请求来说，只要从 large bin 选出的 best-fit 块比请求大，且余块够大，就会切分；对小请求来说，只有前面更合适的路径都没有提供块时，才可能用 large bin 的更大块并切分。

我之前以为“所有小路径都不行才会走 large bin，所以 large bin 切分很罕见”。后来想了一下，large bin 本身就是大请求的正常路径；如果 best-fit 块比请求大，切分是正常的，不是极端兜底。只有“用小请求去 large bin 拿大块切”才是更后面才发生的路径。

### 8.5 binmap

- arena 中的位图；
- 一位对应一个 bin；
- 表示哪些 bin 非空；
- 帮助分配器跳过空 bin，找到下一个可能可用的 bin；
- 不是数量，不是大小表；
- 具体位运算细节可以先不记。

### 8.6 split

`split` 发生在 `malloc` 分配阶段，不是 `free` 阶段。找到的空闲块比 `nb` 大时，从它的前端切出 `nb`，后面留余块。

split 的目的：

- 满足当前申请；
- 不把整块大空间一次占掉；
- 把剩余空间留给以后；
- 减少大块被过早消耗。

普通空闲块 split 后：

- 前面 `nb` 分配给程序；
- 余块进入 unsorted；
- 余块写入正常头部、footer、边界；
- 条件满足时更新 `last_remainder`。

top 的切分和普通空闲块不同：

| 项目 | 从 top 切分 | 从普通空闲块切分 |
|---|---|---|
| 来源 | top | unsorted / large bin 等普通空闲块 |
| 切出部分 | 交给程序 | 交给程序 |
| 剩余部分 | 新 top | 新普通空闲块 |
| 定位方式 | arena `top` 指针 | 放入 unsorted 等结构 |
| 是否挂空闲链表 | 不挂 | 进入 unsorted |
| footer/边界 | 新 top 后面无普通下一块 | 按普通空闲块处理 |

top 切分后的剩余空间仍然是 top，不是 `last_remainder`。

### 8.7 last_remainder

我之前一直把 `last_remainder` 和“某个切分方法”混在一起，后来才分清楚：它其实是 arena 中的指针字段，不是 chunk 字段，也不是一个 bin 或一个独立算法。

它的性质：

- 每个 arena 一份；
- 存的是某个 chunk 的起点；
- 通常指向最近一次切分留下的余块；
- 该余块通常在 unsorted；
- 余块可以很大；
- 是否把新余块设为 `last_remainder`，取决于**当前请求 `nb` 是否属于 smallbin 范围**，而不是余块大小；
- 如果余块后来被分配、被分类到 small/large bin，或不再满足条件，特殊分支就不会触发；
- `last_remainder` 是提示指针，不是保证目标仍在 unsorted 的强约束；特殊分支会自己检查条件。

#### 普通切分与 last_remainder

从普通空闲块切分：

- 请求是小块：余块进入 unsorted，并设为新的 `last_remainder`；
- 请求是大块：余块进入 unsorted，但不更新 `last_remainder`。

top 切分：

- 余块是 top；
- 不更新 `last_remainder`。

#### unsorted 的 last_remainder 特殊分支

扫描 unsorted 时，如果同时满足：

1. 当前请求是小块（smallbin 范围）；
2. 检查到 victim 时，它是 unsorted 中唯一剩下的块；
3. `victim == arena.last_remainder`；
4. `S > nb + MINSIZE`（严格大于）；
5. 前面的 exact-fit 判断没有命中；

那么分配器不再把这个 victim 分类到 small/large bin，而是直接切分。

切分结果：

- 从 victim 前端切出 `nb` 给请求；
- 原地址 `S` 变为已分配块；
- 新余块头写在 `S + nb`；
- 余块仍留在 unsorted；
- 新余块成为新的 `last_remainder`；
- 返回前块给程序；
- 不经过 exact-fit 的 tcache 补填分支。

“唯一剩下的块”指检查到它时 unsorted 中只剩它，不要求一开始就只有它。常规扫描中，前面的 exact-fit 判断已经执行过，所以触发这一分支时可以理解为没有 exact-fit 命中。

#### 目的

连续小块申请时，分配器经常从同一大块的尾部继续切。把最近切分余块保留在 unsorted 并记录为 `last_remainder`，可以让这类请求省去分类和重新搜索，地址也更连续。

这个优化面向小块请求；大请求不会通过“smallbin 范围的 last_remainder”路径。

我后来把它理解成：它是一个“最近切分余块”的提示指针，主要服务连续小请求；不是所有 split 都一定更新它。普通 split 看请求是否小块；top split 永远不更新它；large bin split 也是看请求范围决定。

### 8.8 普通 bins 中 tcache 补填汇总

| 来源 | 触发时机 | 是否返回原 victim | 补填条件 |
|---|---|---|---|
| fastbin | 从 fastbin 取出头块后 | 是 | tcache 可用、当前类有空位 |
| smallbin | 从 smallbin 取出尾块后 | 是 | tcache 可用、当前类有空位 |
| unsorted exact-fit | 扫描到大小正好匹配的块 | 否，最后从 tcache 取 | tcache 可用、当前类有空位，设 `return_cached` |

---

## 9. 把 malloc 路径串起来

```mermaid
flowchart LR
    A["malloc(n)"] --> B["tcache"]
    B --> C["fastbin / smallbin 精确检查"]
    C --> D["unsorted 扫描/分类"]
    D --> E["binmap + best-fit"]
    E --> F["top"]
    F --> G["sysmalloc：扩堆 / mmap"]

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef action fill:#15803d,color:#ffffff,stroke:#15803d;
    class A meta;
    class B,C,D,E,F,G action;
```

每个阶段命中就返回；未命中才继续。图中的顺序在大块/小块下有不同适用条件。

### 9.1 详细顺序

1. **请求规范化**：算出 `nb`。
2. **tcache**：当前类 `counts[idx] > 0` → 取出返回。
3. **fastbin**：若请求在 fastbin 范围，且当前 fastbin 非空 → 取出返回，可能补填 tcache。
4. **smallbin**：若请求在 smallbin 范围，且当前精确 small bin 非空 → 从尾取出返回，可能补填 tcache。
5. **大请求的 fastbin 整理**：请求不在 smallbin 范围时，若有 fastbin 块，可能先 `malloc_consolidate`。
6. **unsorted 扫描**：exact-fit、tcache 补填、`last_remainder` 特殊分支、分类。
7. **普通 bins 查找**：用 bin 索引、`binmap`、large bin 有序链和 nextsize 做 best-fit；可能 split；余块进 unsorted，条件满足时设 `last_remainder`。
8. **top**：若 top 能切出 `nb` 并至少留下 `MINSIZE`，从 top 返回，余量成为新 top。
9. **top 不足**：
   - 若还有未整理的 fastbin 块，可能先整理后重试；
   - 仍不足则进入 `sysmalloc`。
10. **sysmalloc**：向系统要内存，可能扩展主堆，也可能使用 mmap。
11. 系统无法提供时，返回 `NULL`。

### 9.2 top、sysmalloc、mmap

```mermaid
flowchart LR
    A["普通 bins 找不到合适块"] --> B{"top 足够?"}
    B -->|"是"| C["从 top 切出"]
    B -->|"否"| D["sysmalloc"]
    D --> E["扩展主堆 / 更新 top"]
    D --> F["mmap 独立映射"]
    F --> G["新 chunk 带 IS_MMAPPED=1"]

    classDef meta fill:#1d4ed8,color:#ffffff,stroke:#1d4ed8;
    classDef action fill:#15803d,color:#ffffff,stroke:#15803d;
    class A,B,G meta;
    class C,D,E,F action;
```

- top 分配要求能留下一个可用余量，常见判断是 `top size >= nb + MINSIZE`；
- 余量成为新 top，不进入任何 bin，也不是 `last_remainder`；
- `sysmalloc` 是向系统获取更多内存的统一入口；
- 它可能扩展主堆，也可能为足够大的请求使用独立 mmap；
- mmap 不是 `sysmalloc` 之外的一个独立后续步骤，而是在 `sysmalloc` 内部选择；
- mmap 块 `IS_MMAPPED=1`；
- `free` 释放 mmap 块时看 `IS_MMAPPED`，走独立映射释放；
- mmap 阈值通常受配置影响，默认约 128 KiB，具体以目标版本为准。

我之前的草稿里只记了 `free` 拆看 `IS_MMAPPED`，忘了 `malloc` 这一侧也有 mmap 路径。现在补成这样：`malloc` 侧是在普通 bins/top 之后、需要更多内存时由 `sysmalloc` 选择；`free` 侧是对已有块先看 `IS_MMAPPED`。

### 9.3 一个请求可能走哪条路径

- 小块且命中 tcache：tcache；
- 小块、tcache 未命中、当前 fastbin 命中：fastbin；
- 小块、当前 fastbin 未命中、精确 smallbin 命中：smallbin；
- small/large 请求进入 unsorted 后：可能 exact-fit 返回，也可能被分类；
- 普通 bins 无合适块：top；
- top 不足：整理 fastbin（如果条件允许）或 sysmalloc；
- sysmalloc 可能扩堆或 mmap。

注意：

- 大请求不会检查 fastbin/smallbin 的精确小块路径；
- fastbin 的整理可能在进入 unsorted 前或 top 不足时发生；
- tcache 补填会改变之后同大小请求的返回顺序，但不会改变上述阶段顺序；
- `malloc` 返回的 user_data 内容不保证已清零，程序需要自己初始化。

---

## 10. arena、配置和版本

### 10.1 arena 和线程

- arena 是分配区的管理状态，不是逐 chunk 状态表；
- 每个 arena 有自己的一组 `top`、`fastbinsY`、`bins`、`binmap`、`last_remainder` 等；
- 进程可以有多个 arena；
- 线程分配时使用某个 arena，可以切换，也可以共享；
- tcache 每线程一份，独立于 arena；
- 多个 arena 可以有多个 top chunk，分别位于各自管理区域；
- 普通用户不能直接把 arena 当数据块访问，它是分配器内部状态；
- 主分配区通常叫 `main_arena`。

### 10.2 mxfast 和 tunable

`mxfast` 控制 fastbin 最大适用范围，常见入口：

- `mallopt(M_MXFAST, ...)`；
- glibc tunable：`glibc.malloc.mxfast`。

它最终影响内部变量 `global_max_fast`。是否走 fastbin 时比较的是：

```text
chunk 总大小 T <= global_max_fast
```

常见默认 `global_max_fast = 0x80`，所以 fastbin 默认覆盖到 `0x80`；它可调整，不能当成所有环境恒定的常数。

常见 tunable：

- `glibc.malloc.tcache_count`：每类 tcache 容量；
- `glibc.malloc.tcache_max`：tcache 最大支持范围；
- `glibc.malloc.mxfast`：fastbin 上限。

常见设置方式是通过环境变量 `GLIBC_TUNABLES`，例如 `GLIBC_TUNABLES=glibc.malloc.tcache_count=7`。

要区分：

- **tunable**：glibc 的配置机制；
- **mxfast**：其中一个具体参数；
- **global_max_fast**：内部实际阈值。

这些是配置项，不是堆运行时状态，也不等于 arena 里的 counts/top 等字段。不同版本支持情况、默认值可能不同。

### 10.3 版本差异

| 版本 | tcache | tcache entry 变化 | 其它关键变化 |
|---|---|---|---|
| 2.23 | 无 | — | 小块主要走 fastbin |
| 2.26 | 有 | 无 key，next 裸指针 | tcache 初引入 |
| 2.27 | 有 | 无 key | 主流早期 glibc |
| 2.29 | 有 | 增加 key，key 指向 tcache 结构 | 重复释放检测加强 |
| 2.30 / 2.31 | 有 | 同上 | 常见较旧题目版本 |
| 2.32 | 有 | next 使用 safe-linking | tcache/fastbin 单链表防直接指针 |
| 2.33 | 有 | 同上 | — |
| 2.34 | 有 | key 改为随机 `tcache_key` | — |
| 2.38 / 2.39 | 有 | 同上 | 后续版本细节需核对 |
| 2.40 | 有 | 同上 | 普通小块释放通常仍进 unsorted |
| 2.41+ | 有 | 同上 | 普通小块释放可直接进 small bin；大块仍进 unsorted；split/fastbin 整理仍先入 unsorted |
| 2.42+ | 有 | 同上 | 可能有 `tcache_max` 等配置扩大 tcache 范围；以目标版本为准 |

补充：

- safe-linking 从 2.32 起用于 tcache 的 `next` 和 fastbin 的 `fd`；
- 普通 bins 的 `fd`/`bk` 不使用 safe-linking；
- 2.41 的小块直接进 small bin 是性能优化：small bin 每个对应精确大小，直接插入不需要排序；large bin 需要按大小维护，仍先放 unsorted；
- 2.41 之后，split 产生的余块仍进 unsorted；fastbin 整理产生的小块也仍进 unsorted；
- 具体版本的行为、阈值和配置项，以目标 libc 源码为准。

### 10.4 我理解的 2.41 改变动机

- small bin 每个 bin 对应精确大小；
- 小块普通释放并合并后，可以直接插入对应的 small bin，不需要在 unsorted 中等待分类；
- large bin 需要按大小有序、维护主链和 `nextsize`，插入成本更高；
- 把小块直接放到 small bin，把 large 的排序工作推迟，整体更快；
- 这是性能优化，不是安全机制。

---

## 11. 我自己容易混的点

### 11.1 主要结构对比

| 结构 | 头位置 | 链接字段 | 目标 | 顺序 | 是否延迟合并 |
|---|---|---|---|---|---|
| tcache | 每线程 `tcache_perthread_struct.entries[]` | `next` / `key` | 下一个 entry 的 `p` | LIFO | 是 |
| fastbin | arena `fastbinsY[]` | `fd` | 下一 chunk 的 `S` | LIFO | 是 |
| unsorted | arena `bins[1]` | `fd`/`bk` | chunk 的 `S` | 从尾扫描，FIFO | 否，普通路径 |
| small bin | arena `bins[2..63]` | `fd`/`bk` | chunk 的 `S` | FIFO | 普通路径 |
| large bin | arena `bins[64..126]` | `fd`/`bk` + `nextsize` | chunk 的 `S` | 按大小有序，best-fit | 普通路径 |
| top | arena `top` | 无 | top chunk 的 `S` | 特殊 | 特殊 |

### 11.2 字段位置与目标

| 字段 | 位置 | 逻辑目标 |
|---|---|---|
| tcache `entries[idx]` | 每线程 tcache 结构 | 第一个 entry 的 `p` |
| tcache `next` | `p` | 下一个 entry 的 `p` |
| tcache `key` | `p+8` | 校验标记，不是链接 |
| fastbin `fd` | `p` | 下一 chunk 的 `S` |
| unsorted/small/large `fd` | `p` | 下一个 chunk 的 `S` |
| unsorted/small/large `bk` | `p+8` | 前一个 chunk 的 `S` |
| large `fd_nextsize` | `p+0x10` | 尺寸代表块 |
| large `bk_nextsize` | `p+0x18` | 尺寸代表块 |
| arena `last_remainder` | arena | 最近切分余块的 `S` |

### 11.3 易混点清单

1. `p` 是 user_data 起点，`S` 是 chunk 起点；下一个 chunk 是 `S + T`，不是 `p + T`。
2. `PREV_INUSE` 描述前一块，不描述当前块自己。
3. 判断后一块 N 是否空闲，看 N 后面那块 M 的 `PREV_INUSE`；N 自己的 `PREV_INUSE` 描述的是当前块。N 的 `prev_size` 是当前块 free 时的 footer，不是 N 空闲的标志。
4. `prev_size` 在前一块使用时可以给前一块用户区使用；只有前一块空闲时才有效。
5. tcache 的 `p+8` 是 key，不是 `bk`；fastbin 没有使用 `bk`。
6. tcache 的头和 next 指向 user_data 起点；fastbin 和普通 bins 的头/链接指向 chunk 起点。
7. tcache/fastbin 中“字段的位置在 p”不等于“目标就是 p”。
8. fastbin 是单向，tcache 是单向，普通 bins 是双向；large bin 额外有 nextsize 环。
9. 普通 bins 的 `fd`/`bk` 不使用 safe-linking；safe-linking 用于 tcache/fastbin 单链表。
10. tcache 最后一个节点的逻辑 next 是 NULL，但 2.32+ 内存值可能是 `p >> 12`。
11. tcache key 在 2.29+ 存在，和 `bk` 无关；2.26–2.28 没有 key。
12. tcache 一开始为空不代表它不参与；它会接收补填。
13. 正常 `malloc` 中，当前类 tcache 一开始满时会直接走 tcache，不会进 fastbin/smallbin；“tcache 已满”不是 smallbin 入口条件；在 smallbin 路径中，它只能在补填过程中变满。
14. tcache 补填和 `malloc_consolidate` 不同：前者不合并、只放入 tcache；后者清空 fastbin、合并、进 unsorted/top，不碰 tcache。
15. smallbin 和 fastbin 范围重叠时，tcache → fastbin → smallbin 有顺序；走到 smallbin 说明当前 fastbin 类为空，不是所有 fastbin 为空。
16. smallbin 本身不切分；它对应精确大小。更大的块 split 是另一段路径。
17. top 是一个 chunk，但不由普通空闲链表管理；`top` 指针指着的块要满足合法 top 结构，不能随便指一个地址。
18. top 切分后的余块是 top，不是 `last_remainder`，也不进入普通 bins。
19. `last_remainder` 是 arena 字段，指向 chunk 起点；它通常指向 unsorted 中的余块，但不是 bin，也不是函数。
20. 普通 split 的余块通常进 unsorted；top split 是例外。
21. 请求是小块时，普通 split 的新余块通常设为 `last_remainder`；请求是大块时不设置。是否更新看请求范围，不看余块大小。
22. unsorted 的 last_remainder 特殊分支要求请求为小块、检查时它是 unsorted 唯一剩余块、它等于 `last_remainder`、`S > nb + MINSIZE`；该分支直接切分，不经过 tcache exact-fit 补填。
23. 一个块不属于“永远固定”的类别；它会随分配、合并、整理、分类在结构之间移动。
24. `free` 不重新调用 `malloc`；它只是完成合并和登记。下一次 `malloc` 才重新走分配路径。
25. mmap 路径在 `malloc` 中由 `sysmalloc` 选择；在 `free` 中由 `IS_MMAPPED` 检查已有块。
26. tcache/fastbin 不是普通 bins 的一部分；`bin` 是槽位/管理入口，不是空闲 chunk 本身。
27. tcache/fastbin 路径不改 footer、不清 `PREV_INUSE`、不合并；普通路径才做。
28. 合并时已经空闲的邻居如果原先在 bin 里，必须先摘除旧记录，否则管理状态不一致。
29. 空闲块的内容不保证被清零；tcache/fastbin/bins 会覆盖 user_data 开头，free 后原指针不再代表有效数据。
30. 大块释放触发的 fastbin 整理阈值 `0x10000`、trim 阈值默认 128 KiB 等是常见默认，具体以目标版本为准。

### 11.4 几个索引关系

```text
tcache idx  = (T - 0x20) / 0x10
fastbin idx = (T >> 4) - 2
smallbin idx = T >> 4
```

- 在 `0x20..0x80` 上，tcache 和 fastbin 的数值下标相同，但它们属于不同数组；
- smallbin 的 bins 数组下标比 tcache idx 大 2（在 `0x20..0x3F0` 上）；
- largebin 使用分段索引，64 起，126 兜底；
- 这些下标不是同一种东西，不能跨结构直接套用。

### 11.5 大块索引公式（查阅用）

`sz` 是去掉标志位后的 chunk 总大小 `T`，`>>` 是整数右移。

```c
if ((sz >> 6) <= 48)
    idx = 48 + (sz >> 6);
else if ((sz >> 9) <= 20)
    idx = 91 + (sz >> 9);
else if ((sz >> 12) <= 10)
    idx = 110 + (sz >> 12);
else if ((sz >> 15) <= 4)
    idx = 119 + (sz >> 15);
else if ((sz >> 18) <= 2)
    idx = 124 + (sz >> 18);
else
    idx = 126;
```

我被这个公式唬到过，后来决定只记：

```text
T >= 0x400
idx 64..126
64 号覆盖 0x400..0x430
范围越来越宽
126 兜底
```

常数不用背，需要精确下标时查源码或维护一张表就行。

---

## 12. 暂时不深入的地方

这份笔记暂时停在这几个边界上，后续再继续挖：

- `sysmalloc` 的完整内部流程；
- mmap chunk 的详细头部、阈值动态变化、`munmap` 路径；
- 多线程与多 arena 的完整初始化、选择、切换细节；
- 非主分配区的具体边界保护；
- `binmap` 的精确位运算和更新时机；
- large bin 插入/摘除中 `nextsize` 代表块的精确指针重写；
- large bin 同尺寸块之间的具体插入顺序与 tie-breaking 细节；
- 目标版本中 tunable 的默认值和兼容性；
- `tcache_unsorted_limit`、`tcache_max` 等机制在不同版本中的细微差异。

这些不影响目前对普通主路径的整体理解，但以后分析具体题目时要结合目标版本源码核对。

---

## 13. 先攒着的漏洞想法

下面这些是学习过程中顺手记下来的方向，还没验证。先攒着，后面学漏洞时再逐条检查。

1. 修改 `size`，扩大 chunk 覆盖范围，制造重叠或覆盖其它 chunk；
2. chunk 释放/重新分配时不清零，利用残留内容做信息泄露；
3. 修改 `PREV_INUSE`，制造“前一块空闲”的假象，强行向前合并；
4. 修改 `IS_MMAPPED`，让对象的实际状态和释放路径不一致；
5. 修改 `top` 指针，企图改变 top chunk；合法 top 还有位置、大小、边界等约束；
6. 让同一个块同时属于 tcache 和 fastbin，造成双重归属；
7. 修改 `size` 改变大小类/索引，让结构认为它在另一个大小类中；
8. 攻击空闲管理结构本身，而不只是 chunk 头；
9. 从整体上制造“边界/归属不一致”，让分配器把同一段空间交给两个归属方。

这些方向以后都要回到正常流程中检查：改了哪个字段、破坏哪个不变量、哪些检查会拦住、需要维护哪些管理记录。

---

## 14. 参考资料

- glibc `malloc/malloc.c`（以目标版本源码为准）
- [shellphish/how2heap](https://github.com/shellphish/how2heap)
- [ir0nstone: Tcache Keys](https://github.com/ir0nstone/cybersec-notes/blob/master/binexp/heap/tcache-keys.md)
- [HackTricks: Tcache Bin Attack](https://hacktricks.wiki/en/binary-exploitation/libc-heap/tcache-bin-attack.html)
