---
title: 从一条报错看懂 glibc 本地提权漏洞
slug: glibc-gettext-cve-2026-136270
publishedAt: 2026-12-30
summary: su 打印报错时，glibc 连字符串的结束符也一起转了码。结合 CVE-2026-136270 的补丁，看看这次转码如何影响格式字符串，以及如何确认进程已经用上新库。
keywords:
  - CVE-2026-136270
  - glibc 本地提权漏洞
  - glibchit
  - OUTPUT_CHARSET
  - gettext
  - UTF-7
  - libc6 安全更新
tags:
  - Linux
  - glibc
  - 安全漏洞
  - 源码分析
---

## 前言

[Wakefield](https://glibchit.com/) 在 Debian 12 上测试 `su` 时，发现一句德语报错下面多了一行。

```text
+AA56.02657.02658.02659...
```

翻译文件来自 Debian 官方软件包，后面那串数字却是研究人员自己做的标记。**打印函数读完了整句报错，还在往后读。**

这是 glibc 本地提权漏洞 `CVE-2026-136270` 的一个现象。根据 [glibc 安全公告](https://www.openwall.com/lists/oss-security/2026/12/08/8)，受影响的上游版本为 `2.2` 到 `2.44`。攻击者需要能在本机影响程序的环境变量，并执行相应的 setuid 程序。

## 一条报错的处理过程

我们用 `su` 切换到 root，验证通过后才拿到 root Shell。但在常见的 [setuid 配置](https://man7.org/linux/man-pages/man2/execve.2.html)下，`su` 进程一启动，有效用户 ID 就是 `0`。哪怕参数写错了，打印报错时它也已经有了 root 权限。

这句报错在 glibc 里经过了三个步骤。

1. `getopt` 解析命令行参数，发现参数有误，选出对应的报错模板。
2. `gettext` 从语言包里查找译文，按需要转换编码。
3. `fprintf` 解析译文里的占位符，填入程序名、出错的参数等信息。

### 转码后丢了结束符

C 字符串以空字节 `\0` 结尾。比如内存里依次存着 `41 00 42`，按 C 字符串读取时，读到 `00` 就停了，所以只会得到 `A`。

在 [Wakefield 的实验](https://wakefield.co/research/glibc-local-privilege-escalation)里，`gettext` 把德语译文转成了 UTF-7，连句末的 `\0` 也一起转了。

| 原来的内容         | 转码时输出的内容       |
| ------------------ | ---------------------- |
| `Ungültige Option` | `Ung+APw-ltige Option` |
| 句末的 `\0`        | `+AA`                  |

`+APw-` 是 `ü` 的 UTF-7 表示。关键在最后一行，`+AA` 对应的三个字节是 `2b 41 41`，里面没有 `00`。即使转码器把剩余内容输出完，得到完整的 `+AAA-`，也没有空字节。

存放译文的那块内存，之前恰好存过研究人员做的数字标记。`fprintf` 没读到结束符，把后面残留的数字也打印了出来。开头那行输出里，**`+AA` 来自转码，数字来自越界读取。**

### 译文还是一段格式字符串

我们拿同一句文案，换个位置打印。

```c
fprintf(stderr, "%s", "已删除 %d 个文件"); // 已删除 %d 个文件
fprintf(stderr, "已删除 %d 个文件", 3);    // 已删除 3 个文件
```

第一行把文案当普通文本输出。第二行把它放在 `fprintf` 的第二个参数里，`%d` 就成了占位符，告诉函数接下来要取一个整数。

`su` 的报错用的是第二种写法。**越界读到的内容也成了格式字符串的一部分。** 一旦多出占位符，`fprintf` 就会尝试读取调用方没传的参数。研究人员最终利用这个问题，在 `su` 提示输入密码前取得了 root 权限。

## glibc 的两处修复

修复前，普通用户可以通过环境变量 `OUTPUT_CHARSET` 决定特权进程用什么编码输出译文。

只在转码后补一个 `\0`，能解决上面提到的越界读取。但有些编码转换还可能产生原文里没有的 `%` 字节，改变格式字符串的含义。所以 [glibc 的补丁](https://github.com/bminor/glibc/commit/360590d3b2339f1418e82806c334a3dffc7313e7)选择在[安全执行模式](https://man7.org/linux/man-pages/man3/getenv.3.html)下，直接忽略调用者指定的输出编码。

1. **启动时清理。** 在 `sysdeps/generic/unsecvars.h` 里把 `OUTPUT_CHARSET` 加入清理列表，由动态加载器移除。
2. **取值时再判断。** 程序启动后还可以调用 `setenv` 把变量设回来。`intl/dcigettext.c` 里的 `get_output_charset` 改用 `__libc_secure_getenv`，在安全执行模式下读到的始终是 `NULL`。

```diff
- const char *value = getenv ("OUTPUT_CHARSET");
+ const char *value = __libc_secure_getenv ("OUTPUT_CHARSET");
```

[上游回归测试](https://github.com/bminor/glibc/commit/1f8c1acf541900086c021a7f8d885a2545f1d637)用的是 `cheese` 的德语译文 `Käse`。其中的 `ä` 用 ASCII 表示不了，正好可以用来判断转码有没有生效。普通程序指定 ASCII 并允许近似转换，得到的全是 ASCII 字符。安全执行模式下，即使重新设置了这个变量，拿到的仍然是 UTF-8 的 `Käse`。

## 确认补丁是否生效

Debian 和 Ubuntu 会把安全补丁合到各自维护的版本里。比如 [Debian 12](https://security-tracker.debian.org/tracker/CVE-2026-136270) 的 `2.36-9+deb12u14` 受影响，`2.36-9+deb12u15` 已修复，光看 `2.36` 分不出来。

```bash
cat /etc/os-release
dpkg-query -W -f='${binary:Package}\t${Status}\t${Version}\n' libc6
```

确认安装状态为 `install ok installed`，再按系统版本核对完整包版本。下表列的是各分支首次修复这个漏洞的版本。

| 发行版                                                              | 修复版本           |
| ------------------------------------------------------------------- | ------------------ |
| [Debian 12](https://security-tracker.debian.org/tracker/DLA-4975-1) | `2.36-9+deb12u15`  |
| [Debian 13](https://security-tracker.debian.org/tracker/DSA-6693-1) | `2.41-12+deb13u6`  |
| [Ubuntu 22.04 LTS](https://ubuntu.com/security/notices/USN-9730-1)  | `2.35-0ubuntu3.19` |
| [Ubuntu 24.04 LTS](https://ubuntu.com/security/notices/USN-9730-1)  | `2.39-0ubuntu8.13` |
| [Ubuntu 26.04 LTS](https://ubuntu.com/security/notices/USN-9730-1)  | `2.43-2ubuntu2.8`  |
| [Ubuntu 26.10](https://ubuntu.com/security/notices/USN-9730-1)      | `2.44-1ubuntu2.2`  |

低于表中对应版本时，用系统的包管理器安装安全更新。如果容器里的 `libc6` 也受影响，还要更新镜像并替换旧容器。

这次我在 Debian 13 上查到，`libc6` 已经升级，新启动的 Shell 加载的是新库，之前启动的 Nginx 主进程却还在用旧库。所以查完包版本，我又核对了[哪些进程仍在使用旧库](https://manpages.debian.org/bookworm/debian-goodies/checkrestart.8.en.html)。重启后再看，Nginx 加载的库文件和磁盘上的新版 `libc6` 就对上了。
