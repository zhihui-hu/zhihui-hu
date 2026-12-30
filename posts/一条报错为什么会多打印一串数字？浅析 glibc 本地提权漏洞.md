---
title: 一条报错为什么会多打印一串数字？浅析 glibc 本地提权漏洞
slug: glibc-gettext-cve-2026-136270
publishedAt: 2026-12-30
summary: su 还没提示输入密码，一句德语报错后面却多了一串数字。结合之前写过的 Node.js DNS 截断问题，看看 gettext 转码时字符串的结束符去了哪里，glibc 为什么改了两处环境变量处理逻辑，以及怎么确认 Debian、Ubuntu 已装上补丁。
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
  - Node.js
---

## 前言

做国际化的时候，假如测试提了个 bug，说切到德语后，页面上的 `ü` 显示成了 `+APw-`，我们大概率会先去看下编码。

如果他又补了一句，下面还多打印了一串数字，整个语言包里都搜不到呢？

最近看了 Wakefield 写的 [glib\*hit](https://glibchit.com/)，他们在 Debian 12 上碰到的就是这么个问题。只不过这句文案是 `su` 打印的参数错误提示。截取原文里多出来的那一行。

```text
+AA56.02657.02658.02659...
```

**这串数字他们认识，正是他们之前做的标记。**

翻译文件用的是 Debian 软件包自带的，怎么把他们自己的东西给打印出来了？还有，`su` 连密码都没问，怎么就能拿到 root 了？

这个问题出在 GNU C 库，也就是我们常说的 glibc，漏洞编号为 `CVE-2026-136270`。

先说下影响范围。根据 [glibc 在 2026 年 12 月 8 日发布的公告 GLIBC-SA-2026-0033](https://www.openwall.com/lists/oss-security/2026/12/08/8)，这是一个**本地提权漏洞**。攻击者需要能影响目标系统上程序的环境变量，并且能在本机执行相应的 setuid 程序。网站部署在 Linux 上，不代表访客发个 HTTP 请求就能拿到服务器的 root 权限。

用 Debian、Ubuntu 的同学可以先看文末的 `libc6` 修复版本，通过系统的包管理器安装安全更新。

## 还没输密码，su 哪来的权限？

平时我们用 `su` 切换到 root，输入密码，验证通过，拿到一个新的 Shell。按这个顺序，很容易觉得 `su` 也是在密码验证通过之后才有 root 权限的。

**`su` 进程有 root 权限，跟我们拿到一个 root Shell，是两回事。**

以常见的安装方式为例，`su` 这个可执行文件属于 root，并且设置了 setuid 位。按 [execve(2)](https://man7.org/linux/man-pages/man2/execve.2.html) 的说明，setuid 生效时，Linux 在执行这个文件的那一刻，就会把进程的有效用户 ID 设为文件所有者的用户 ID，这里就是 `0`。

我们原来的 Shell 依然是普通用户的 Shell。接下来 [su](https://man7.org/linux/man-pages/man1/su.1.html) 还要通过 PAM 做身份验证，判断是否允许我们切换用户。

那如果参数写错了呢？`su` 打印一句错误提示就退出了，压根走不到输密码那一步。但打印这句话的时候，它已经有了 root 权限。

## 上次少读了一截，这次多读了一截

之前写 [Node.js 10 月安全更新](/blog/nodejs-october-2026-security-brotli-tls-dns)的时候，提到过一个 [DNS 查询被截断的问题](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)。JavaScript 里拿到的是完整的域名，传到底层，遇到一个空字节，后面那一截就没了。

我们在 Node.js 里拿个简单的字符串来看下。

```js
const str = 'A\0B';

console.log(str.length); // 3
console.log(str[2]); // B
console.log(Buffer.from(str).toString('hex')); // 410042
```

最后一行拆开来看，`41` 是 A，`00` 是空字节，`42` 是 B。JavaScript 字符串有自己的长度，`\0` 在这里只占一个位置，后面的 B 照样取得到。

如果把这三个字节交给一个按 [C 字符串](https://man7.org/linux/man-pages/man7/string_copying.7.html)读取的函数，只告诉它从哪里开始，它读到第一个 `00` 就结束了。所以它读到的是 A。

现在反过来想一下，如果我们想让它读到 A 就停，结果中间那个 `00` 被转成了几个可打印的字符呢？

### 翻译完了，为什么还要转一次码？

平时写前端，我们可能会用 `t('invalidOption')` 拿一句翻译好的文案。在 glibc 里，`gettext` 也做类似的事情。它找到译文后，有时还要把语言包里的文字转换成程序需要的输出编码。

这里有两个容易混淆的环境变量。`LANGUAGE` 影响优先查找哪种语言的翻译，`OUTPUT_CHARSET` 可以指定译文用什么编码输出。**选德语和选 UTF-7 是两件独立的事。**

拿 [Wakefield 报告](https://wakefield.co/research/glibc-local-privilege-escalation)里那句报错的一部分来看。

| 处理过程             | 内容                   |
| -------------------- | ---------------------- |
| 英文原文             | `invalid option`       |
| 查到的德语翻译       | `Ungültige Option`     |
| 把德语翻译转成 UTF-7 | `Ung+APw-ltige Option` |

这里的 `+APw-` 恰好就是 `ü` 的 UTF-7 表示。按这个编码去看，它转得没问题。

问题出在这句话的最后。**`gettext` 把末尾用来表示字符串结束的 `\0` 也一起拿去转码了。**

再看下开头那串数字，前面还有三个字符 `+AA`。这就是转码器处理 `\0` 时已经输出的部分。把 `+AA` 也拆成十六进制来看，得到的是 `2b 41 41`，一个 `00` 都没有。

那等转码器把剩下的内容输出完就好了？`\0` 单独转成完整的 UTF-7 是 `+AAA-`，里面照样没有空字节。

报错末尾的换行符只负责换行。负责告诉打印函数「这句话到这里就结束了」的那个空字节，没了。

于是打印函数读完译文还在继续往后读，读到了后面内存里残留的那串数字。去语言包里找，当然找不到。

## 多打印几个字符，跟提权有什么关系？

到这里为止，我们只解释了为什么会越界读取。那离拿到 root 还差在哪？

先来看两行 C 代码。

```c
fprintf(stderr, "%s", "已删除 %d 个文件");
fprintf(stderr, "已删除 %d 个文件", 3);
```

第一行会原样输出「已删除 %d 个文件」，第二行输出的是「已删除 3 个文件」。

同一句话，放在第三个参数里是要打印的内容，放在第二个参数里就是**格式字符串**。`fprintf` 会解析里面的 `%d`，再去取对应的参数。[printf(3)](https://man7.org/linux/man-pages/man3/printf.3.html)

我们做国际化的时候，肯定不会给「已删除 1 个文件」「已删除 2 个文件」各配一条翻译。我们会把带占位符的文案交给翻译，等用的时候再把数量填进去。

Wakefield 分析的这条报错也是一样的。解析命令行参数的 `getopt` 把翻译好的模板传给了 `fprintf` 的第二个参数。这样一来，`fprintf` 连译文后面多读出来的内容也会按格式字符串去解析。假如里面又多了一个占位符，调用方可没给这个占位符传参数。

这就是为什么那串数字值得继续查下去。它说明调用者提供的数据跑进了一个特权进程正在解析的模板里。Wakefield 报告称，研究人员最终利用这个格式字符串问题，在 `su` 询问密码之前拿到了 root。

### 这个漏洞藏了 26 年？

按研究团队梳理的时间线，glibc 在 1999 年加入了指定输出编码的环境变量 `OUTPUT_CHARSET`，2000 年发布的 glibc 2.2 已经带上了 UTF-7 转换器。到 2026 年，刚好 26 年。

不过，那串数字为什么刚好跟在报错后面，还跟 2020 年的两次代码改动有关。解析字符集名称时，程序临时用过一块内存，里面就有研究人员做的标记。等这块内存释放后，存放译文时又恰好用到了它。

所以，公告里写的 glibc `2.2` 到 `2.44` 是上游受影响的版本范围。拿今天的实验结果往前推，说 26 年来每个版本都能用同样的方式拿到 root，就不准确了。

## glibc 是怎么修的？

看到这里，我的第一反应是，转完码再在末尾补一个 `\0` 不就行了？

翻了下 [glibc 的修复提交](https://github.com/bminor/glibc/commit/360590d3b2339f1418e82806c334a3dffc7313e7)，改了两个文件，UTF-7 的转换代码一行都没动。

提交说明里还提到了另一种情况。有的编码转换完以后，原文里本来没有的 `%` 字节也可能出现。即便这次把结尾补上了，前面那段格式字符串也可能已经变了。

再回过头来看，问题出在哪？普通用户启动了一个具有 root 权限的程序，这个程序居然还在用普通用户传进来的 `OUTPUT_CHARSET`，决定怎么转换自己要解析的格式字符串。

### 启动时清了一次，取值时为什么还要管？

Linux 会通过 `AT_SECURE` 标记告诉程序是否需要进入安全执行模式。前面提到的普通用户执行 setuid 程序，导致实际用户 ID 和有效用户 ID 不一致，就是其中一种情况。[secure_getenv(3)](https://man7.org/linux/man-pages/man3/getenv.3.html)

第一处改动在 `sysdeps/generic/unsecvars.h`。glibc 把 `OUTPUT_CHARSET` 加到了 `UNSECURE_ENVVARS` 里。安全执行模式下，动态加载器在程序启动时就把它从环境里清掉了。

第二处在 `intl/dcigettext.c` 的 `get_output_charset` 里。只看 glibc 自己编译时走的分支，改动如下。

```diff
- const char *value = getenv ("OUTPUT_CHARSET");
+ const char *value = __libc_secure_getenv ("OUTPUT_CHARSET");
```

前面已经清掉了，为什么这里还要改？

因为程序运行起来以后，还可以调用 `setenv` 再把它设回来。这时候用 `getenv` 就又能拿到值了。换成 `__libc_secure_getenv`，只要还处于安全执行模式，取到的就是 `NULL`。

### 怎么知道这两处都改对了？

接着看 glibc 在下一个提交里补的[回归测试](https://github.com/bminor/glibc/commit/1f8c1acf541900086c021a7f8d885a2545f1d637)。测试用例里有这么一条翻译。

```text
msgid "cheese"
msgstr "Käse"
```

我们把 `cheese` 换成更常用的 `Hello` 行不行？

`Hello` 翻译成德语是 `Hallo`。我们要求输出 ASCII，最后拿到了 `Hallo`。这时候你能判断 `OUTPUT_CHARSET` 到底有没有生效吗？

还真看不出来。因为 `Hallo` 这几个字母，在 UTF-8 和 ASCII 里的字节完全一样。换成 `Käse` 就不一样了，中间那个 `ä` 用 ASCII 表示不了。

再看测试里做了哪些事情。

1. 普通模式下，要求输出 ASCII 并允许近似转换。先确认拿到的结果既不是英文原文，也和 UTF-8 的 `Käse` 不同，而且每个字节都在 ASCII 范围内。
2. 让程序以 setgid 的方式重新运行，进入安全执行模式。先用普通的 `getenv` 检查，确认启动时确实清掉了 `OUTPUT_CHARSET`。
3. 程序自己再把这个变量设回去，重新取翻译。这次要求拿到的就是 UTF-8 的 `Käse`。

我觉得第一步挺容易漏掉的。假如启动时照常清理环境变量，`gettext` 里干脆把读取 `OUTPUT_CHARSET` 的逻辑删了，后面两步也能通过。可这么一改，普通程序也没法指定输出编码了。第一步刚好能把这个问题测出来。

## 升级完还是 2.36，补丁装上了吗？

拿 Debian 12 举个例子。在 [Debian 安全跟踪页](https://security-tracker.debian.org/tracker/CVE-2026-136270)上，`2.36-9+deb12u14` 标的是受影响，到了 `2.36-9+deb12u15` 就已经修复了。

两个都是 `2.36`，区别在最后的 `u14` 和 `u15`。Debian 把安全补丁合到了自己维护的版本里，光看前面的 `2.36` 根本区分不出来。

在 Debian、Ubuntu 上，我们可以先看下系统版本，再用 [dpkg-query](https://manpages.debian.org/bookworm/dpkg/dpkg-query.1.en.html) 查本机安装的 `libc6`。

```bash
cat /etc/os-release
dpkg-query -W -f='${binary:Package}\t${Status}\t${Version}\n' libc6
```

确认状态是 `install ok installed`，再对照下表，找自己系统对应的那一行。表里列的是各发行版首次修复这个漏洞的包版本，同一发行版、同一分支下更新的安全包也可以。资料核对截至 2026 年 12 月 30 日。

| 发行版                                                              | 修复版本           |
| ------------------------------------------------------------------- | ------------------ |
| [Debian 12](https://security-tracker.debian.org/tracker/DLA-4975-1) | `2.36-9+deb12u15`  |
| [Debian 13](https://security-tracker.debian.org/tracker/DSA-6693-1) | `2.41-12+deb13u6`  |
| [Ubuntu 22.04 LTS](https://ubuntu.com/security/notices/USN-9730-1)  | `2.35-0ubuntu3.19` |
| [Ubuntu 24.04 LTS](https://ubuntu.com/security/notices/USN-9730-1)  | `2.39-0ubuntu8.13` |
| [Ubuntu 26.04 LTS](https://ubuntu.com/security/notices/USN-9730-1)  | `2.43-2ubuntu2.8`  |
| [Ubuntu 26.10](https://ubuntu.com/security/notices/USN-9730-1)      | `2.44-1ubuntu2.2`  |

如果还没装上补丁，通过当前发行版的包管理器安装安全更新，再查一次 `libc6`。项目如果跑在容器里，记得在容器里也查一下。宿主机更新了，旧镜像里的 `libc6` 不会跟着更新。用到受影响软件包的镜像也要带上补丁重新构建，再替换旧容器。

## 结语

回头再看开头那句报错，`ü` 变成 `+APw-`，我们一眼就能看到。反倒是平时压根看不见的 `\0`，也跟着转了个码，才让后面那串数字跑了出来。

上次写 Node.js 的时候，字符串中间多了个 `\0`，C 少读了一截。这次末尾少了个 `\0`，C 又多读了一截。两篇连起来看，倒是把 C 字符串在哪里结束这个知识点复习了两遍。
