---
title: PHP2Shell 漏洞解读：一次内存不足如何变成远程代码执行，以及该怎么升级
slug: php2shell-cve-2026-109618-109619
publishedAt: 2026-10-22
summary: 从版本排查与官方修复开始，回顾 PHP2Shell 的披露经过，结合 Zend 源码解释半初始化哈希表、跨请求悬空状态、内存泄露与代码执行之间的关系，并补充 mod_php 与 FPM 的差异、分层复现方法和临时缓解的边界。
keywords:
  - PHP2Shell
  - PHP 漏洞
  - CVE-2026-109618
  - CVE-2026-109619
  - PHP 8.4.27
  - PHP 8.3.36
  - mod_php
  - PHP-FPM
tags:
  - PHP
  - 安全漏洞
  - 源码分析
  - 工程实践
  - AI
---

## 前言

2026 年 10 月 21 日前后，很多人发现一些平时很稳定的网站突然打不开了：荷兰议会下议院、荷兰 MijnOverheid、比利时外交部、苏格兰爱丁堡市议会，甚至 BBC 的《神秘博士》节目页面。芬兰干脆临时关闭了政府的公共网络服务。

这些下线报道首先说明运营方在**主动避险**，不能据此判断网站已经被攻破。原因是 PHP 官方即将发布两个严重漏洞的修复，而漏洞信息在补丁发布前就已经泄露。这组漏洞被称为 **PHP2Shell**，编号为 CVE-2026-109618 和 CVE-2026-109619。

“AI 找到藏了 20 年的漏洞”是这次讨论中一个很醒目的概括，但还需要展开：漏洞确实是在 AI 辅助审计中被确认的，“20 年”说的是这类问题的历史，不能直接理解成某一行代码的年龄。

我们先把需要立即处理的事情列出来，再回顾事件、源码与复现方法，后面展开具体的版本检查和配置。

**资料核对截至 2026 年 10 月 22 日。** 技术细节以 PHP 官方公告、发行版说明和源码为准。文中的复现步骤未在本次写作中执行，研究团队已公开验证的结果与实验预期会分别说明。Reddit 讨论用来整理读者的疑问，不作为漏洞影响的最终依据。

## 先处理：找到 Web 进程，升级并替换旧实例

如果正在维护 PHP 网站，可以先按这个顺序操作：

1. **确认 Web 服务实际使用的 PHP 版本和 SAPI**。终端里的 `php -v` 可能与 Apache、FPM 或容器里的版本不同。
2. **升级到本分支的修复版本或更新版本**：PHP `8.5.12`、`8.4.27`、`8.3.36`、`8.2.35`；发行版软件包则以供应商回移补丁的完整包版本为准。
3. **替换全部旧工作进程和旧容器**，再从真实请求路径确认版本，不能只看安装命令成功。
4. 暂时无法更新时，按官方建议降低暴露；如果做不到有效隔离，可以先停止对外提供相关服务。

版本与缓解依据是 [PHP 官方安全公告](https://www.php.net/archive/2026.php#2026-10-21-5)；[英国 NCSC 的提醒](https://www.ncsc.gov.uk/news/critical-security-issue-affecting-php)同样强调，无法立即修复时应考虑暂时下线。后文会解释为什么关闭上传进度、增加内存或启用 WAF，都不能单独视为完成修复。

## 发生了什么

### 1. 时间线

| 时间（UTC）           | 事件                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 2004 年               | Stefan Esser 公开了 PHP 第一个与 `memory_limit` 相关的远程漏洞，这是本次研究的思路起点                                          |
| 2024 年               | OSTIF 组织、Quarkslab 执行的外部审计中，PHP 核心开发者发现了 OOM 问题的早期迹象，但当时没有找到可利用的路径，修复方案也迟迟未定 |
| 2026-07-30            | 安全公司 Calif 作为 OpenAI “Patch the Planet” 项目的一部分，开始审计 PHP                                                        |
| 2026-08-11            | Calif 报告了无条件的远程代码执行；OpenAI 同日独立报告了相同根因                                                                 |
| 2026-08-24            | Wiz 报告了更多攻击路径                                                                                                          |
| 2026-10-20 约 15:00   | 两个 CVE 编号在论坛和社交媒体上流出，附带错误的发布时间和 CVSS 分数                                                             |
| 2026-10-20 19:30      | PHP 官方提前发布预告，并把补丁时间从 22 日提前到 21 日 14:00                                                                    |
| 2026-10-20 约 20:00   | Calif 误发了利用演示视频，删除后仍有副本传播；视频不等于完整可复用的利用脚本                                                    |
| 2026-10-21 07:41      | Chainguard 提前发布了包含补丁的镜像，攻击者可以对比二进制差异                                                                   |
| 2026-10-21 14:00 前后 | PHP 发布 8.5.12、8.4.27、8.3.36、8.2.35                                                                                         |

时间线主要依据 [PHP Foundation 的事件说明](https://thephp.foundation/blog/2026/10/21/todays-php-security-release-and-how-were-strengthening-php-security/) 和 [Calif 的技术文章](https://calif.io/php2shell)。

PHP Foundation 在说明中承认，2024 年发现问题后迟迟没有修复，是“结构性失败”：安全团队靠共识做决定，几种修复方案又各有兼容性代价，加上熟悉引擎内部的人手不足，修复工作反复停滞。

### 2. 为什么网站要主动下线

一般的安全更新，管理员排个维护窗口升级即可。这次不同，有三个因素叠加：

- **影响面极大**。PHP 支撑着 WordPress、Drupal、Joomla、Magento、MediaWiki 等大量系统，主机面板和各种设备的管理界面里也常常内置 PHP。
- **不需要登录**。在 Apache mod_php 上，攻击请求在任何应用代码执行之前就能触发问题，跟网站写得好不好无关。
- **信息提前泄露**。补丁发布前，CVE 编号、一段演示视频和预发布镜像都已经流出，留给管理员的准备时间被压缩。

这里要把“扫描”“利用尝试”和“成功入侵”分开。[Cloudflare 的一手说明](https://blog.cloudflare.com/php-vulnerabilities-waf-protection/)确认观察到了攻击流量及载荷变形；PHP Foundation 则表示，在正式披露时，团队检查过当时流传的 PoC，尚未识别出可工作的利用。这两者观察的对象与时间范围不同，不能合并成“尚无攻击”，也不能直接写成“所有网站已经被攻破”。

因此，英国 NCSC 给出的建议很直接：**无法立即修复的系统，考虑先下线，直到完成防护**。这反映的是漏洞披露与补丁部署之间的暴露窗口，不代表每个临时下线的网站都已经发生入侵。

于是就出现了文章开头的景象。被报道下线的服务，除了前面列出的政府网站，还包括荷兰国立公共卫生与环境研究所、比利时网络安全中心、法国内政部网站、维基媒体的多项配套服务，以及日本的一批游戏和电商平台。

## 技术背景：一次内存不足，怎么就变成了 RCE

PHP2Shell 对应两组相关的内存安全问题，官方给两者的评分都是 CVSS v4.0 **9.2（Critical）**。可以先用一张表区分：

| 问题                                | 被破坏的状态                           | 危险操作发生在什么时候                                 |
| ----------------------------------- | -------------------------------------- | ------------------------------------------------------ |
| CVE-2026-109618：OOM corruption     | 当前操作发布了尚未完成初始化的数据     | 异常退出后，当前请求的清理代码把半成品当成有效对象     |
| CVE-2026-109619：stale global state | 工作进程保留了指向已释放请求内存的状态 | 后续请求在正常初始化之前，使用上一个请求留下的悬空状态 |

两者可能出现在同一条利用链里，但“同一个请求清理半成品”和“后续请求消费旧指针”是不同的失败阶段，阅读研究文章时不要混为一谈。

### 1. 前提：PHP 用 longjmp 处理致命错误

PHP 引擎主要由 C 实现。受影响的内存管理路径在触发 OOM 时，会通过 `zend_bailout()` 使用 `longjmp()` 跳出当前执行上下文，而不沿着每一层调用正常返回。其他部分致命错误也可能中断原生操作，但不能把所有 PHP 错误、异常都等同于这条路径。

这种做法要求：**退出之后仍然可达的数据，必须处于后续清理能够安全处理的状态**。如果某段代码执行到一半、数据只初始化了一部分，这时被强行打断，清理阶段读到的就是一个“半成品”。C 的 `longjmp()` 不会自动回滚之前改过的计数器，也不会替每一层补上被跳过的清理操作。

### 2. CVE-2026-109618：OOM 打断了初始化

Calif 的文章里给了一个很典型的例子，出自 Zend 哈希表插入函数 `_zend_hash_str_add_or_update_i`。下面摘自修复前 [PHP 8.5.11 的 `Zend/zend_hash.c`](https://github.com/php/php-src/blob/php-8.5.11/Zend/zend_hash.c)，省略了与解释无关的分支：

```c
idx = ht->nNumUsed++;
ht->nNumOfElements++;
p = ht->arData + idx;
p->key = key = zend_string_init(str, len, GC_FLAGS(ht) & IS_ARRAY_PERSISTENT);
/* 省略引用计数调试分支 */
p->h = ZSTR_H(key) = h;
HT_FLAGS(ht) &= ~HASH_FLAG_STATIC_KEYS;
/* 非 HASH_LOOKUP 分支 */
ZVAL_COPY_VALUE(&p->val, pData);
```

计数器先加一，新槽位就已经对清理代码“可见”；然后才分配 key。如果恰好在分配 key 时内存耗尽，后面的赋值全被跳过。但计数器已经加过了，请求清理时 `zend_array_destroy()` 会按 `nNumUsed` 遍历，把这个槽位里残留的旧字节当成有效数据来释放。

剩下的问题是：**攻击者能不能让 OOM 恰好发生在这一刻？** 研究者找到了两种办法：

- **绕过 `post_max_size`**。PHP 用请求头里声明的 `Content-Length` 和 `post_max_size` 比较，却不限制实际读入的字节。分块传输的 HTTP/1.1 请求，或者没有长度的 HTTP/2 请求，都可以绕开这个检查。
- **用很小的请求体耗尽内存**。`filename=""` 的空上传字段不计入 `max_file_uploads`，但 PHP 仍会为它在 `$_FILES` 中创建 name、type、tmp_name 等 6 个条目；字段名如果是 `files[a][b][c]...` 这样的多层嵌套，每个条目都要建出完整层级。于是几 MB 的请求体，能在 PHP 内部膨胀成上百 MB 的哈希表。

两种方法提供了不同的内存压力入口，并不要求每条攻击链都同时使用。攻击者还需要结合目标构建与内存布局，调整分配顺序，让失败尽量落在可利用的中间状态；“可以触发 OOM”距离“可以精确利用”还有一段路。

另外，`post_max_size` 的问题需要前端确实把相应请求传给 PHP，不能理解成所有 HTTP/2 请求都会绕过所有代理。请求体字节数与内部占用也不是同一个量：原始字段名可能只有一份，解析后却要生成多层 `HashTable`、`Bucket` 和字符串，上传元数据还会把层级展开多次。

为什么 mod_php 风险最高？官方通告解释：Apache mod_php **无论请求启动是否成功，都会执行请求清理**。而 multipart 请求体的自动解析发生在请求启动阶段，这意味着整个攻击在应用代码运行之前就已完成。PHP-FPM 则会在请求启动失败时直接让子进程退出，避开了这条最直接的路径，但在应用代码运行后仍可能触达，因此同样被列为受影响。

### 3. CVE-2026-109619：上一个请求留下的“幽灵状态”

PHP 的工作进程会连续处理很多请求。进程里有一些全局变量（错误信息、会话、扩展状态等）会暂时指向某个请求自己的内存。请求结束前，这些全局变量必须清空，然后请求内存才能释放。

问题出在两个环节：

- **生产者**：如果在全局状态设置之后、复位之前发生了致命错误（包括 OOM、执行超时），复位就会被跳过，全局变量仍然指向即将释放的内存。
- **消费者**：同一个工作进程处理下一个请求时，有些操作会在正常初始化**之前**运行，读到这个悬空指针。

官方通告列出了两类重要的状态与早期消费入口：

1. **PHP 8.5 的致命错误回溯**：回溯保存在 `EG(last_fatal_error_backtrace)` 中，清理时漏掉复位；后续请求在正常初始化前产生的诊断信息，可以成为消费者。这个已确认的组合不能简化成“打开回溯就能被任何请求利用”。
2. **会话上传进度（session upload progress）**：这个功能默认开启，不需要应用调用 `session_start()`，就能在普通模块初始化之前触达 Session 处理；它可以成为产生或消费残留状态的入口，仍然需要具体的中断点与后续消费操作。

这类跨请求路径要求两次请求落到同一个工作进程上。进程越多、流量越杂，命中同一进程可能需要更多尝试，但并不能消除风险。

以上是[官方跨请求状态通告](https://github.com/php/php-src/security/advisories/GHSA-6wmf-4rv5-p3rp)描述的生产者与消费者模型。Wiz 另外公开了涉及 OPcache 共享状态的变体，可能跨工作进程发生，不能把“所有 PHP2Shell 变体都必须命中同一个 PID”当成通用结论。

### 4. 所以，“藏了 20 年”是怎么回事

把几个时间点放在一起就清楚了：

- **2004 年**：Stefan Esser 发现了第一个 `memory_limit` 远程漏洞，“OOM 中断引擎留下脏状态”这一类问题从那时起就为人所知。
- **2012 年**：PHP 5.4.0 发布。Calif 能追溯到的最早受影响代码路径，就来自这个版本。
- **2024 年**：审计中再次发现 OOM 问题，但没有证明可利用。
- **2026 年**：证明了可利用，并且是默认配置下未授权的 RCE。

所以，“20 年”说的是漏洞类型的历史；Calif 确认能追溯到的受影响路径至少到 PHP 5.4.0，大约 14 年。这里不能进一步推断每个变体都在同一版本引入。

## 从未初始化槽位到代码执行，中间还有哪些步骤

读到这里，很容易产生一个疑问：清理代码用了错误的指针，通常不是直接崩溃吗？为什么能变成执行攻击者的代码？

[Reddit 讨论](https://www.reddit.com/r/programming/comments/1xbo19y/php2shell_critical_vulnerabilities_in_the/)里，也有人问到了这一点。要回答它，需要把“非法状态”“内存操作能力”和“完整 RCE”拆开。

### 1. 空槽位不一定是全零，也不一定能被攻击者控制

从 PHP 逻辑看，这个槽位还没初始化；从原生堆分配器看，这块内存以前可能被其他对象用过，后来释放，再分配给当前哈希表。因此其中可能残留旧对象的字节。

清理代码如果按有效 `zval` 处理它，就可能把这些字节解释成类型信息、对象指针或引用计数对象。普通情况下，结果可能只是正常退出、错误读取、错误释放或进程崩溃，具体取决于那个时刻的内容。

攻击者需要进一步安排分配与释放的顺序，让可控内容占据之后会被错误解释的位置。这类安排常被称为堆布局控制或 heap grooming。它并不是“POST 里写一个地址，PHP 就会跳过去”。

### 2. 析构行为如何被放大

PHP 清理值时，会根据值的类型决定是否处理字符串、数组、对象及其引用计数。如果类型与地址来自错误内存，原本合法的析构逻辑就可能对错误对象读写。

所以，一条可能的利用链应当这样理解：

```text
攻击者影响分配与释放顺序
          ↓
OOM 或其他致命中断留下非法状态
          ↓
清理代码或下一请求消费这份状态
          ↓
残留字节被误当成指针、类型或内部计数
          ↓
形成可利用的内存读取或写入能力
          ↓
结合具体布局与可达调用，进一步实现代码执行
```

这里每一步都要有证据。错误释放不自动等于任意地址写，任意地址写也不自动等于稳定 RCE。构建选项、扩展、分配器和地址随机化都会影响后续利用。

例如，Calif 在分析反序列化变体时，展示了析构记录里的 `used_slots` 如何在旧状态被重新占用后，影响后续 `zval` 的写入位置；这是具体的写入原语。它不能直接套用到每一种半初始化哈希表问题上。相关推导见 [Calif 的完整技术分析](https://calif.io/php2shell/)。

### 3. 为什么“请求太大”不等于“必然 RCE”

至少有四件事需要区分：

- 前端直接拒绝请求，PHP 根本没有解析请求体。
- PHP 触发内存限制，但退出时相关对象处于可安全清理的状态。
- PHP 留下非法状态，后续操作触发崩溃。
- 攻击者能控制后续使用的数据，进一步形成可重复的读取、写入或代码执行。

HTTP 413、500、内存耗尽日志和一次崩溃，能证明的事情各不相同。这也是为什么不能拿一个大请求返回 500，就把它写成“漏洞复现成功”。

## 为什么没有上传接口，也可能触达漏洞

前端开发里常见的直觉是：页面没有文件选择框，后端没有上传路由，就不存在上传攻击面。

但是请求体解析可能早于应用路由和鉴权：

```text
Web 服务器将请求交给 PHP
  → PHP 请求启动
  → 自动解析 multipart / 注册输入变量
  → 上传进度触达 Session 状态
  → 普通模块初始化
  → 执行业务脚本、框架路由与鉴权
```

这解释了两件事：其一，mod_php 上的已确认路径可以在业务代码执行前触发；其二，在路由中禁止上传或者执行 `ini_set()`，可能已经晚了。PHP 的[上传进度文档](https://www.php.net/manual/en/session.upload-progress.php)也明确说明，该功能在脚本执行前就会写入 Session。

不过，前端已经禁止相关内容类型或请求没有被交给 PHP，就会改变具体入口的可达性。这里强调的是检查真实请求链路，而不是用页面有没有上传按钮判断风险。

### mod_php 和 FPM 的差别在哪里

| 阶段                         | Apache mod_php                                     | PHP-FPM                                  |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------- |
| 请求启动失败                 | 仍进入请求清理，已确认存在应用代码执行前的利用路径 | 子进程退出，这个进程不会接着处理下一请求 |
| 启动成功后发生致命错误       | 可能留下被后续请求使用的状态                       | 同样需要检查，工作进程可能继续处理请求   |
| 是否可以因为采用它而跳过升级 | 不可以                                             | 不可以                                   |

所以，“FPM 在启动失败时退出”只切断了特定时序。研究者仍然可以寻找业务执行阶段可触达的解码等操作，再由后续上传进度在初始化前消费旧状态。应用相关入口是否存在，要按实际系统确认。

普通 INI 配置也不能一概而论。官方通告指出，FPM 接收到前端传入的 `PHP_VALUE` / `PHP_ADMIN_VALUE` 时，可能在初始化前产生诊断；pool 配置、`.user.ini` 的生效时机不同。不能看到配置文件里有同一个选项，就推断它提供了相同的早期消费者。

## 不只拿 shell：内存泄露也需要关注

Wiz 展示的一条路径涉及 `PS(id)`，它本应指向有效的 Session ID。旧请求异常结束后，如果它还指向已经释放的 `zend_string`，后续上传进度处理就可能把被重新占用的内存当成 Session ID，并把相应内容编码进 `PHPSESSID` 响应 Cookie。

这不是“知道另一个用户的 Session ID 就能登录”那种普通会话问题，而是 PHP 把不属于当前请求的进程内存当成了字符串。Wiz 报告验证过无需认证的进程内存泄露，且应用不必主动调用 `session_start()`。[Wiz 技术说明](https://www.wiz.io/blog/php2shell-php-rce)同时介绍了反序列化状态、致命回溯和 OPcache 变体。

对排查来说，这意味着：即便没有写入 WebShell，也不能直接排除影响；异常巨大或格式异常的 Session Cookie、multipart 请求后的内存错误与 worker 退出，都值得关联分析。它们仍是调查线索，不是单独确认入侵的证据。

## 官方补丁修在哪里

如果只把某一个哈希表计数器挪到后面，能修复一个中断点，却无法覆盖其他扩展、错误处理和跨请求残留状态。因此这次采用了引擎层面的处理。

[PHP 官方修复提交](https://github.com/php/php-src/commit/31c0ea7d7ff1d1fccb6492e52dab544011628065)主要覆盖两类变化：

### 1. 调整 OOM 的退出方式

在可控的 PHP 内存限额路径上，不再在任意原生操作中间直接跳出，而是记录延迟 OOM，安排在虚拟机安全点处理，让正在进行的内部操作有机会收束到一致状态。

这里还需要第二条边界：如果内存继续增长到更高的 hard limit，就立即退出进程，避免再对可能不安全的状态执行通常的清理。**这不是取消 `memory_limit`**，而是把可控退出与必须立即终止的情况分开处理。[OOM 官方通告](https://github.com/php/php-src/security/advisories/GHSA-w8hw-w9fx-j79w)说明了这项设计。

### 2. 在释放请求内存时复位更广的状态

修复后的 [PHP 8.5.12 `zend_shutdown_executor_values()`](https://github.com/php/php-src/blob/php-8.5.12/Zend/zend_execute_API.c)补充了这些复位操作，下面是其中一段：

```c
ZVAL_UNDEF(&EG(last_fatal_error_backtrace));
EG(record_errors) = false;
EG(num_errors) = 0;
EG(errors) = NULL;
EG(error_handling) = EH_NORMAL;
EG(exception) = NULL;
```

关键是生命周期顺序：不能等下一请求正常初始化时才覆盖旧指针，因为早期诊断和上传进度可能先用到它。补丁还处理了 Session 等相关路径；因此应安装包含完整修复的发行版，不能只摘取上面几行当成通用补丁。

## 如何分层复现，才不会把 500 当成 RCE

下面区分“请求解析的内存放大”“非法状态”“完整利用”。实验只面向本机一次性环境，不涉及线上目标。这里给出的是实验方法，**没有本次执行日志，也不声称完成了 RCE 复现**。

### 1. 固定环境与对照版本

可以准备 PHP `8.5.11` 与 `8.5.12` 两套同配置实验环境。先使用 Apache mod_php 观察已确认的启动阶段路径，再单独研究 FPM；不要在对照中同时更换 PHP、SAPI、扩展和代理配置。

每次记录完整版本、SAPI、worker PID、`memory_limit`、`post_max_size`、上传进度开关及加载扩展。实验用单 worker 可以更容易观察跨请求状态，但这只是控制变量，不能据此声称生产环境默认也是单 worker。

### 2. 先观察空上传字段的内存放大

在实验 Web 根目录放置下面的 `probe.php`，不连接任何业务数据：

```php
<?php
header('Content-Type: application/json');
error_log('probe entered, pid=' . getmypid());
echo json_encode([
    'version' => PHP_VERSION,
    'sapi' => PHP_SAPI,
    'pid' => getmypid(),
    'peak_bytes' => memory_get_peak_usage(true),
    'files_fields' => count($_FILES, COUNT_RECURSIVE),
], JSON_PRETTY_PRINT);
```

用下面的 Python 程序构造一个本地请求体。它只生成文件，不发送网络请求；`parts` 可以先从很小的值开始观察。

```python
from pathlib import Path

boundary = "php2shell-local-lab"
parts = 20
depth = 16
body = bytearray()

for i in range(parts):
    name = f"files[{i}]" + "[nested]" * depth
    body.extend((
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{name}"; filename=""\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
        "\r\n"
    ).encode())

body.extend(f"--{boundary}--\r\n".encode())
Path("body.bin").write_bytes(body)
print("request bytes:", len(body))
```

假设实验服务只绑定本机 `18085` 端口，发送一次：

```bash
curl --max-time 10 -sS \
  -H 'Content-Type: multipart/form-data; boundary=php2shell-local-lab' \
  --data-binary @body.bin \
  http://127.0.0.1:18085/probe.php
```

先保留普通请求作为基线，再在受资源限制的环境中逐步调整分段数与嵌套深度，同时保持请求体低于实验配置的 `post_max_size`。如果观察到内存使用上升或 OOM，这只能支持解析过程的内存放大；小样本没有触发 OOM，也不能反过来证明版本安全。

如果请求启动时已经失败，业务脚本的 `probe entered` 可能不会出现，应同时看 Apache/PHP 日志。新版本仍然可以报告正常的内存限额错误，因为补丁没有承诺接受无限输入。

### 3. 继续复现非法状态，需要调试器证据

要验证哈希表中断问题，应在带调试符号的旧版本中跟踪 `_zend_hash_str_add_or_update_i()`、OOM 退出与 `zend_array_destroy()`：记录失败时的 `nNumUsed`，确认计数器已经增加，而新 Bucket 的关键字段尚未完成赋值，随后清理是否仍然消费了该槽位。

跨请求变体则要继续证明：请求 A 发布的状态在释放请求堆后仍然可达，请求 B 由相同 worker 处理，并在正常初始化前使用了该状态。仅仅看到两次请求的 PID 一样，或者第二次请求返回 500，都不足以证明 UAF。

如果使用 AddressSanitizer，也要说明分配器与构建差异。更改 `USE_ZEND_ALLOC` 等选项可能改变 PHP 的内存限制和堆布局，不能把某个检测构建上的结果无条件套用到发行包。

### 4. 完整 RCE 还要保留什么

完整复现应给出固定版本、配置、输入、实际输出、进程或内存证据，并在补丁版本上做同环境对照。研究团队的 RCE 演示可以说明他们验证过的目标与影响，不能代替自己尚未执行的复现记录。

上面的实验覆盖输入解析与状态检查方法；完整 RCE 的影响判断依据研究方公开材料，本文没有执行完整利用。

## 先确认自己是否受影响

### 1. 对照修复版本

| 分支                 | 修复版本           | 说明                                                         |
| -------------------- | ------------------ | ------------------------------------------------------------ |
| PHP 8.5.x            | 8.5.12             | 官方发布                                                     |
| PHP 8.4.x            | 8.4.27             | 官方发布                                                     |
| PHP 8.3.x            | 8.3.36             | 官方发布                                                     |
| PHP 8.2.x            | 8.2.35             | 官方发布；8.2 将于 2026-12-31 停止支持                       |
| PHP 7.4、8.0、8.1    | 无官方二进制       | 官方提供了最小化源码补丁，或使用发行版、LTS 厂商的回移补丁   |
| 更早的已停止维护分支 | 无对应官方常规更新 | 不能因未列入新发行版而认为安全；迁移，或核实供应商的补丁覆盖 |

受影响的运行方式包括 PHP-FPM、Apache mod_php、php-cgi、FrankenPHP 和 LiteSpeed（LSAPI）。只在命令行跑脚本、不处理 Web 请求的 PHP，不在这次的主要攻击面上。

上表表示本轮的上游修复基线，不是“这个版本永远没有其他漏洞”。PHP 为 7.4、8.0、8.1 提供紧急源码回移补丁，也不意味着恢复了这些分支的常规支持。

### 2. 查实际处理请求的 PHP，而不是终端里的 php

命令行里的 `php -v` 和 Web 服务用的可能是两个不同的二进制。分别检查：

```bash
# 命令行 PHP
php -v

# PHP-FPM（不同发行版的命令名可能是 php-fpm8.3 等）
php-fpm -v

# Apache 是否加载了 mod_php
apachectl -M 2>/dev/null | grep -i php
```

最可靠的办法是让 Web 服务自己告诉你。可以临时放一个只有你能访问的脚本，确认后立即删除：

```php
<?php
header('Content-Type: application/json');
echo json_encode([
    'version' => PHP_VERSION,
    'sapi' => PHP_SAPI,
    'pid' => getmypid(),
    'memory_limit' => ini_get('memory_limit'),
    'post_max_size' => ini_get('post_max_size'),
    'upload_progress' => ini_get('session.upload_progress.enabled'),
], JSON_PRETTY_PRINT);
```

`PHP_SAPI` 会显示 `apache2handler`（mod_php）、`fpm-fcgi`、`cgi-fcgi`、`litespeed` 等，用来判断风险等级。

配置值也要从这条真实请求路径确认。修改 CLI 的 `php.ini`，并不能证明 FPM pool、Apache 目录配置或容器中也已经生效。多实例服务要分别确认，负载均衡后一次请求命中新进程，不代表其他旧实例已经全部替换。

### 3. 发行版软件包要看厂商公告

Debian、Ubuntu、RHEL、AlmaLinux 等发行版经常把补丁回移到旧的版本号上，所以**不能只看前三段版本号**。查已安装的包：

```bash
# Debian / Ubuntu
dpkg -l | grep -E '^ii\s+php'

# RHEL / AlmaLinux / Rocky
rpm -qa | grep -i '^php'
```

然后对照所用发行版针对 CVE-2026-109618、CVE-2026-109619 的安全公告。例如 [AlmaLinux 已经发布了修复包](https://almalinux.org/blog/2026-10-21-php2shell-cve-2026-109618-cve-2026-109619/)。

比如 [Ubuntu USN-8948-1](https://ubuntu.com/security/notices/USN-8948-1)列出的修复包中：

| 系统             | `php-fpm` 对应包 | 本轮公告列出的修复包版本  |
| ---------------- | ---------------- | ------------------------- |
| Ubuntu 24.04 LTS | `php8.3-fpm`     | `8.3.6-0ubuntu0.24.04.13` |
| Ubuntu 22.04 LTS | `php8.1-fpm`     | `8.1.2-1ubuntu2.28`       |

可以看到，`8.3.6` 和 `8.1.2` 看上去都低于上游修复线，但完整的软件包已经回移补丁。这也是扫描器只比较 `PHP_VERSION` 时容易误报的原因。上表只适用于对应 Ubuntu 发行版和软件包，不能拿去判断其他仓库中的同名版本。

PHP 官方 10 月 21 日的归档公告还记录了 `rpms.remirepo.net` 当天的更新缺口。这是特定时间点的信息；实际处置时，应重新核对正在使用的软件源，而不是把某个仓库永久归类为“没有补丁”。

### 4. 别漏掉“看不见的 PHP”

盘点时容易遗漏的地方：

- Docker 镜像，包括构建阶段和运行阶段使用的基础镜像。
- cPanel、Plesk 等主机控制面板。
- 路由器、NAS、监控系统等设备内置的管理后台。
- 内网的 phpMyAdmin、Roundcube、Nextcloud、Zabbix 之类的工具。
- 外包或第三方托管的网站。

## 升级与临时缓解

### 1. 首选：升级并重启所有工作进程

```bash
# Debian / Ubuntu（以 8.3 为例，具体包名以发行版为准）
sudo apt update
sudo apt install --only-upgrade 'php8.3*'
sudo systemctl restart php8.3-fpm   # 或 sudo systemctl restart apache2

# RHEL 系
sudo dnf upgrade 'php*'
sudo systemctl restart php-fpm      # 或 sudo systemctl restart httpd
```

使用 Docker 镜像的，先将 `Dockerfile` 的 `FROM` 更新到包含补丁的 tag 或 digest，再重新拉取并构建：

```bash
docker build --pull --no-cache -t my-app .
```

`--pull` 不会把固定的旧版本标签自动升级成新版本。构建完成后还需要部署新镜像、替换原有容器，并确认最终运行层的版本。

升级后再用前面的脚本确认 Web 服务里的版本。**只装了新包而没有重启进程，旧代码仍在内存里运行。**

### 2. 暂时不能升级：按官方建议缩小攻击面

以下措施来自 [PHP 官方公告](https://www.php.net/archive/2026.php)。官方反复强调：**它们只能降低特定路径的风险，不能让系统变得安全。**

针对 CVE-2026-109618：

- 设置 `memory_limit=-1`，并确保应用无法改回有限值。
- 调低 `post_max_size`：不需要上传文件的，用 `8M`；需要上传的，用 `32M`；`upload_max_filesize` 要小于 `post_max_size`。
- 在 Web 服务器或代理层限制请求体大小、字段数量、multipart 分段数和嵌套深度，并且要覆盖没有 `Content-Length` 的请求。
- **不要**用 `RLIMIT_AS` 或 `RLIMIT_DATA` 代替，它们会让底层 `mmap()` 失败，反而触发漏洞路径。

针对 CVE-2026-109619：

- 设置 `session.upload_progress.enabled=0`。
- PHP 8.5 设置 `fatal_error_backtraces=0`。
- 清理每请求生效且会在初始化前产生诊断的无效或废弃配置，并修复攻击者可触达的致命错误和超时路径。
- 修改后重启**所有**工作进程。

这里的“诊断”不要求错误真的显示给用户。相关全局状态可能在 PHP 判断是否报告、显示或记录错误之前就被访问，因此关闭 `display_errors`、`log_errors`、调整 `error_reporting` 或使用 `@`，都不能当成修复。

PHP-FPM 可以写在 pool 配置里，用 `php_admin_*` 防止应用覆盖：

```ini
; /etc/php/8.3/fpm/pool.d/www.conf
php_admin_value[memory_limit] = -1
php_admin_value[post_max_size] = 8M
php_admin_value[upload_max_filesize] = 4M
php_admin_flag[session.upload_progress.enabled] = off
; 仅 PHP 8.5
; php_admin_flag[fatal_error_backtraces] = off
```

Apache mod_php 写在站点或全局配置里：

```apache
<IfModule php_module>
    php_admin_value memory_limit -1
    php_admin_value post_max_size 8M
    php_admin_value upload_max_filesize 4M
    php_admin_flag session.upload_progress.enabled off
</IfModule>
```

注意，`session.upload_progress.enabled` 必须在请求解析之前生效，**不能**用 `ini_set()` 或 FPM 的 `.user.ini` 来设置。

`memory_limit=-1` 本身也有代价：它去掉了 PHP 对单个请求的内存保护，可能让内存耗尽型拒绝服务变得更容易。所以要配合前端的请求体限制，以及容器或 cgroup 的内存上限。官方建议这类上限最好只杀掉出问题的那个工作进程，而不是整个容器。

如果业务完全不需要 multipart 表单，可以直接在前端拦截这类请求。性能允许的话，也可以设置 `pm.max_requests=1`，让每个 FPM 子进程只处理一个请求，从而切断跨请求的残留状态。

不过，`pm.max_requests=1` 只对同一 FPM 子进程复用相关的路径有意义，不能覆盖当前请求清理问题和 OPcache 共享状态变体，还会增加进程创建开销。不要把它视为本轮漏洞的通用修复方案。

### 3. WAF 提供保护，为什么仍然要升级

Cloudflare 表示，10 月 21 日 03:02 UTC 起，使用其免费或付费 WAF 的客户默认获得了相关防护。它还结合请求和响应识别异常，因为单看请求未必足以区分攻击与正常上传。[Cloudflare 的说明](https://blog.cloudflare.com/php-vulnerabilities-waf-protection/)同时要求用户更新 PHP。

应用侧需要确认的是：所有入口是否都经过这层防护，源站能否被直接访问，规则是否启用且没有被例外配置绕过。边缘拦住某种载荷，说明对应请求被防护层处理，并不代表源站中的内存安全问题已经消失。

### 4. 修补之后：检查是否已被入侵

补丁关闭了已修复的漏洞路径，还需要调查补丁发布前的暴露窗口，尤其是已经出现异常的系统：

- 检查 Web 目录中最近新增或修改的 `.php` 文件。
- 查看 Web 服务器和 PHP 日志中集中出现的大体积 multipart 请求、内存耗尽错误和工作进程崩溃。
- 关联异常 `PHPSESSID` 响应、重复的 500、进程被替换的时间，以及对应请求是否到达业务代码。
- 排查以 Web 服务账号身份启动的异常进程和外连。
- 如果发现异常，按入侵事件处理：保留现场、隔离主机、轮换服务器上能读到的密钥和数据库密码。

没有 WebShell 不代表没有内存读取；但一次 OOM 也不能证明凭证已经泄露。排查结论应保留这些区别。

## 更大的图景

### 1. AI 让找漏洞变快了，但方向仍需人来定

这次的研究涉及 Calif、OpenAI 和 Wiz。Wiz 说明使用了 Wiz Atlas、Gemini 4 Argon 与 GPT-5.6 Sol，并强调模型降低了分析和适配不同内存布局的工作量。这里的进展不只在“扫描出可疑代码”，还在于将中断点、状态生命周期和后续消费串成了可验证的攻击链。

不过 Calif 研究员 Ryan Austin 的总结很值得一读。他说，大家此前已经用 AI 对 PHP 做了大量审计，他原本没期望能找到什么严重问题。真正起作用的，是他了解 PHP 的漏洞历史，主动引导模型去找 2004 年那类问题的“远亲”。他的观察是：模型默认会从最新、最有名的漏洞出发做变体分析，而不会主动回到冷门的老旧利用手法上。

另一面是维护者的压力。PHP Foundation 提到，自 7 月 1 日以来，团队已经发布了 15 个 CVE，同时处理了 100 多个无效、重复或无法复现的报告。AI 能帮忙验证和归并报告，但每个判断和补丁仍然需要人来完成。

### 2. 政府网站上的“老 PHP”

这次下线潮中政府网站特别显眼。从运维角度看，一个实际问题是：Drupal、WordPress 等系统可以由不同供应商长期维护，网站运营者需要知道底层 PHP 由谁更新、软件包来自哪里，以及能否当天替换所有实例。不能只知道 CMS 的版本。

荷兰政府也特别说明，Rijksoverheid.nl 等许多网站并不使用 PHP，不受影响。可见“先知道自己有什么”本身就是安全能力的一部分。

### 3. 运行时漏洞与语言争论，需要分开看

讨论里还有一种常见反应：以后不用 PHP，是不是就能避开这类问题？

具体到本轮，问题发生在原生运行时的内存管理、异常退出与请求生命周期。业务代码即便没有直接处理原生指针，也会使用这些能力。这不意味着运行时的设计没有问题；恰恰相反，哪些状态在错误之后仍然可达、由谁复位，是需要修复的架构约束。

同时，高层语言并不会自动消除其原生依赖中的风险。同一轮 [Node.js 安全更新](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)里，就有 Brotli 解码器越界写入问题。工程上更有用的做法，是确认自己使用的运行时、原生依赖和更新渠道，而不是用语言名称替代风险判断。

## 结语

PHP2Shell 把两个生命周期问题连接了起来：内部操作被致命中断时，哪些半成品会被清理代码看见；请求结束后，哪些全局状态仍然指向已经释放的内存。研究团队证明了其中一些路径可以在默认配置下发展成未授权 RCE，其他路径则依赖具体应用、配置和内存布局。

落到实际操作上，就是三件事：找到真正处理 Web 请求的 PHP 进程；升级到 8.5.12、8.4.27、8.3.36、8.2.35 或厂商的补丁版本，并重启所有工作进程；对于补丁前就暴露在公网的系统，再做一次入侵排查。

还在用 PHP 7.x 甚至更早版本的，这次真的该迁移了。

## 参考文章

- [PHP：2026 年 10 月安全公告与版本发布](https://www.php.net/archive/2026.php)
- [GHSA-w8hw-w9fx-j79w：RCE via OOM corruption（CVE-2026-109618）](https://github.com/php/php-src/security/advisories/GHSA-w8hw-w9fx-j79w)
- [GHSA-6wmf-4rv5-p3rp：RCE via stale global state（CVE-2026-109619）](https://github.com/php/php-src/security/advisories/GHSA-6wmf-4rv5-p3rp)
- [PHP Foundation：Today's PHP Security Release, and How We're Strengthening PHP Security](https://thephp.foundation/blog/2026/10/21/todays-php-security-release-and-how-were-strengthening-php-security/)
- [Calif：php2shell 技术文章](https://calif.io/php2shell)
- [Wiz：PHP2Shell 技术分析与研究时间线](https://www.wiz.io/blog/php2shell-php-rce)
- [PHP：完整状态与 OOM 修复提交](https://github.com/php/php-src/commit/31c0ea7d7ff1d1fccb6492e52dab544011628065)
- [PHP 8.5.11：Zend 哈希表插入源码](https://github.com/php/php-src/blob/php-8.5.11/Zend/zend_hash.c)
- [PHP 8.5.12：执行器关闭与状态复位源码](https://github.com/php/php-src/blob/php-8.5.12/Zend/zend_execute_API.c)
- [PHP：Session 上传进度文档](https://www.php.net/manual/en/session.upload-progress.php)
- [Ubuntu：USN-8948-1 修复包公告](https://ubuntu.com/security/notices/USN-8948-1)
- [Cloudflare：PHP2Shell 防护与攻击流量观察](https://blog.cloudflare.com/php-vulnerabilities-waf-protection/)
- [英国 NCSC：PHP 严重安全问题提醒](https://www.ncsc.gov.uk/news/critical-security-issue-affecting-php)
- [Reddit：PHP2Shell 讨论，仅作为问题线索](https://www.reddit.com/r/programming/comments/1xbo19y/php2shell_critical_vulnerabilities_in_the/)
- [BBC：Websites taken down worldwide as critical PHP cyber-security update issued](https://www.bbc.com/news/articles/cmly0lg3w5x2o)
- [The Brussels Times：Major websites go offline as critical PHP vulnerability triggers security fears](https://www.brusselstimes.com/belgium/2371464/major-websites-go-offline-as-critical-php-vulnerability-triggers-security-fears)
- [AlmaLinux：php2shell 修复包发布](https://almalinux.org/blog/2026-10-21-php2shell-cve-2026-109618-cve-2026-109619/)
- [Wikipedia：PHP2Shell](https://en.wikipedia.org/wiki/PHP2Shell)
